/** Facts stated in raw notes. Only empty client fields should be filled from this. */

export type NoteDemographics = {
  clientName?: string;
  dob?: string;
  pronouns?: string;
  yearLevel?: string;
  school?: string;
  parent1?: string;
  parent1Relationship?: string;
  parent2?: string;
  parent2Relationship?: string;
};

const RELATIONSHIP: Record<string, string> = {
  mum: "Mother",
  mom: "Mother",
  mother: "Mother",
  dad: "Father",
  father: "Father",
};

function clean(value: string): string {
  return value.replace(/\s+/g, " ").replace(/[.,;]+$/, "").trim();
}

function isoDate(raw: string): string | undefined {
  const text = raw.trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (!dmy) return undefined;
  const day = dmy[1].padStart(2, "0");
  const month = dmy[2].padStart(2, "0");
  let year = dmy[3];
  if (year.length === 2) year = Number(year) > 30 ? `19${year}` : `20${year}`;
  return `${year}-${month}-${day}`;
}

function looksLikePersonName(line: string): boolean {
  const text = clean(line);
  if (!text || text.length > 60 || /\d/.test(text)) return false;
  const words = text.split(" ");
  if (words.length < 2 || words.length > 4) return false;
  return words.every((word) => /^[A-Z][a-zA-Z'-]+$/.test(word));
}

export function extractClientDemographicsFromNotes(notes: string): NoteDemographics {
  const found: NoteDemographics = {};
  const lines = notes.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  const nameLine = lines.find(looksLikePersonName);
  if (nameLine) found.clientName = clean(nameLine);

  const dobMatch = notes.match(
    /\b(?:DOB|D\.O\.B\.|date of birth|born)\b\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/i
  );
  if (dobMatch) {
    const iso = isoDate(dobMatch[1]);
    if (iso) found.dob = iso;
  }

  const pronounMatch = notes.match(/\bpronouns?\s*[:\-]\s*(he\/him|she\/her|they\/them)\b/i);
  if (pronounMatch) found.pronouns = pronounMatch[1].toLowerCase();

  const yearMatch = notes.match(/\bYear\s+(Prep|Kindy|Kindergarten|\d{1,2})\b/i);
  if (yearMatch) {
    const year = yearMatch[1];
    found.yearLevel = /^\d+$/.test(year) ? String(Number(year)) : year[0].toUpperCase() + year.slice(1).toLowerCase();
  }

  for (const line of lines) {
    const schoolMatch = line.match(/^(?:At\s+)?(.+\b(?:School|Centre|Center|College|Academy)\b.*)$/i);
    if (!schoolMatch) continue;
    const school = clean(schoolMatch[1]);
    if (/^school\b/i.test(school) || school.length < 8) continue;
    found.school = school;
    break;
  }

  const parents: Array<{ name: string; relationship: string }> = [];
  const named = /\b([A-Z][a-zA-Z'-]+)\s*\((mum|mom|mother|dad|father)\)/gi;
  const roleFirst = /\b(mum|mom|mother|dad|father)\s*\(([A-Z][a-zA-Z'-]+)\)/gi;
  for (const match of notes.matchAll(named)) {
    parents.push({ name: match[1], relationship: RELATIONSHIP[match[2].toLowerCase()] });
  }
  for (const match of notes.matchAll(roleFirst)) {
    parents.push({ name: match[2], relationship: RELATIONSHIP[match[1].toLowerCase()] });
  }
  const unique = parents.filter(
    (parent, index) => parents.findIndex((other) => other.name === parent.name) === index
  );
  if (unique[0]) {
    found.parent1 = unique[0].name;
    found.parent1Relationship = unique[0].relationship;
  }
  if (unique[1]) {
    found.parent2 = unique[1].name;
    found.parent2Relationship = unique[1].relationship;
  }

  return found;
}

const FIELD_LABEL: Record<keyof NoteDemographics, string> = {
  clientName: "client name",
  dob: "date of birth",
  pronouns: "pronouns",
  yearLevel: "year level",
  school: "school",
  parent1: "parent 1",
  parent1Relationship: "parent 1 relationship",
  parent2: "parent 2",
  parent2Relationship: "parent 2 relationship",
};

/** Fill empty client fields from one or more note texts. Earlier texts win. */
export function fillEmptyClientFieldsFromNotes<T extends NoteDemographics>(
  current: T,
  notes: string[]
): { next: T; filled: string[] } {
  let next = current;
  const filled: string[] = [];
  for (const note of notes) {
    const result = fillEmptyClientFields(next, extractClientDemographicsFromNotes(note));
    next = result.next;
    for (const label of result.filled) {
      if (!filled.includes(label)) filled.push(label);
    }
  }
  return { next, filled };
}

/** Copy a note fact only when that client field is still empty. */
export function fillEmptyClientFields<T extends NoteDemographics>(
  current: T,
  extracted: NoteDemographics
): { next: T; filled: string[] } {
  const next = { ...current };
  const filled: string[] = [];
  (Object.keys(FIELD_LABEL) as Array<keyof NoteDemographics>).forEach((key) => {
    const incoming = extracted[key]?.trim();
    if (!incoming) return;
    const existing = String(current[key] ?? "").trim();
    if (existing) return;
    next[key] = incoming as T[typeof key];
    filled.push(FIELD_LABEL[key]);
  });
  return { next, filled };
}
