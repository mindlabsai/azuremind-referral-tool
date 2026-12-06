import type { ReviewApplyHint, ReviewFinding } from "./types";

/** Instruction copy for the clinician. It is not a passage the engine should paste. */
const MANUAL_INSTRUCTION =
  /^(label |add |summarise |summarize |note |write |document |use |align |replace |record |reframe )/i;

function stripWrappingQuotes(value: string): string {
  return value.trim().replace(/^['"‘’]+|['"‘’]+$/g, "").trim();
}

function quotedPhrases(text: string): string[] {
  return [...text.matchAll(/['"‘’]([^'"‘’]{2,160})['"‘’]/g)].map((match) => match[1].trim()).filter(Boolean);
}

/** Turn “Replace 'wrong' with 'right'” and “Use 'right'” into a real text swap. */
function swapFromInstruction(finding: ReviewFinding): ReviewApplyHint | null {
  const edit = finding.suggestedEdit?.trim() ?? "";
  const excerpt = finding.evidenceExcerpt?.trim() ?? "";
  const detail = finding.detail ?? "";
  // A full passage can contain a quoted phrase. That phrase is not a swap instruction.
  if (edit.length > 160 && !MANUAL_INSTRUCTION.test(edit) && !/^replace\b/i.test(edit)) return null;

  const replaceCmd = edit.match(
    /replace\s+(.+?)\s+with\s+(.+?)(?:\s+to\s+match|\s+so\b|\s+exactly\b|[.]|$)/i
  );
  if (replaceCmd) {
    const find = stripWrappingQuotes(replaceCmd[1]);
    const replace = stripWrappingQuotes(replaceCmd[2]);
    if (find && replace && find !== replace) {
      return { mode: "replace_all_in_section", find, replace };
    }
  }

  const useCmd = edit.match(/\buse\s+['"‘’]([^'"‘’]+)['"‘’]/i);
  if (useCmd) {
    const wanted = useCmd[1].trim();
    const expanded = expandedForm(excerpt, wanted) ?? quotedWrongForm(detail, wanted);
    if (expanded && expanded !== wanted) {
      return { mode: "replace_all_in_section", find: expanded, replace: wanted };
    }
  }

  if (excerpt) {
    const inExcerpt = quotedPhrases(`${edit}\n${detail}`).filter(
      (phrase, index, all) => excerpt.includes(phrase) && all.indexOf(phrase) === index
    );
    const corrections = quotedPhrases(`${edit}\n${detail}`).filter(
      (phrase, index, all) => !excerpt.includes(phrase) && all.indexOf(phrase) === index
    );
    if (inExcerpt.length === 1 && corrections.length === 1 && inExcerpt[0] !== corrections[0]) {
      return { mode: "replace_all_in_section", find: inExcerpt[0], replace: corrections[0] };
    }
  }

  return null;
}

function expandedForm(excerpt: string, wanted: string): string | null {
  const words = wanted.split(/\s+/).filter(Boolean);
  if (!excerpt || words.length < 2) return null;
  const re = new RegExp(
    `\\b${escapeRegExp(words[0])}(?:\\s+\\S+){1,3}?\\s+${escapeRegExp(words[words.length - 1])}\\b`,
    "g"
  );
  const hits = (excerpt.match(re) ?? []).filter((hit) => hit.toLowerCase() !== wanted.toLowerCase());
  hits.sort((a, b) => a.length - b.length);
  return hits[0] ?? null;
}

function quotedWrongForm(detail: string, wanted: string): string | null {
  const words = wanted.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  return (
    quotedPhrases(detail).find((phrase) => {
      const parts = phrase.split(/\s+/);
      return (
        parts.length > words.length &&
        parts[0]?.toLowerCase() === words[0]?.toLowerCase() &&
        parts[parts.length - 1]?.toLowerCase() === words[words.length - 1]?.toLowerCase()
      );
    }) ?? null
  );
}

/** The replacement Fix it can write. Plain instructions stay with Accept. */
export function engineApplyHint(finding: ReviewFinding): ReviewApplyHint | null {
  const parsed = finding.kind === "observation_source" ? null : swapFromInstruction(finding);
  if (parsed) return parsed;
  if (finding.applyHint && !MANUAL_INSTRUCTION.test(finding.applyHint.replace.trim())) {
    return finding.applyHint;
  }
  const revised = finding.suggestedEdit?.trim() ?? "";
  if (!revised || MANUAL_INSTRUCTION.test(revised)) return null;
  const excerpt = finding.evidenceExcerpt?.trim() ?? "";
  if (excerpt.length > 12) {
    return { mode: "replace_all_in_section", find: excerpt, replace: revised };
  }
  if (finding.sectionId !== "patient-details") {
    return { mode: "insert_paragraph", find: "", replace: revised };
  }
  return null;
}

/** Apply a prepared replacement. A missing span leaves the section unchanged. */
export function applyReviewHintToText(text: string, hint: ReviewApplyHint): string {
  if (hint.mode === "insert_paragraph") {
    const paragraph = hint.replace.trim();
    if (!paragraph || text.includes(paragraph)) return text;
    return text.trim() ? `${text.trim()}\n\n${paragraph}` : paragraph;
  }
  if (!hint.find) return text;
  if (hint.mode === "replace_opening_sentence") {
    const trimmed = text.trimStart();
    if (trimmed.startsWith(hint.find)) {
      return text.replace(hint.find, hint.replace);
    }
    // Fallback: replace first sentence-like chunk
    const first = trimmed.match(/^[\s\S]{10,400}?[.!?](?=\s|$)/);
    if (first && first.index != null) {
      const leadWs = text.match(/^\s*/)?.[0] ?? "";
      return leadWs + hint.replace + trimmed.slice(first[0].length);
    }
    return hint.replace + (trimmed ? `\n\n${trimmed}` : "");
  }

  return replaceAllLoose(text, hint.find, hint.replace);
}

function replaceAllLoose(text: string, find: string, replace: string): string {
  const needle = find.trim();
  if (!needle) return text;
  if (text.includes(needle)) return text.split(needle).join(replace);
  const pattern = needle.split(/\s+/).map(escapeRegExp).join("\\s+");
  const probe = new RegExp(pattern, "i");
  if (!probe.test(text)) return text;
  return text.replace(new RegExp(pattern, "gi"), replace);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function foldMatch(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201A\u201B\u2032\uFF07]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function flexWord(word: string): string {
  const normalized = word.replace(/[\u2018\u2019\u201A\u201B\u2032\uFF07]/g, "'");
  return escapeRegExp(normalized).replace(/'/g, "[\\u0027\\u2019]");
}

function openingPattern(excerpt: string, words: number): RegExp | null {
  const parts = excerpt.trim().split(/\s+/).filter(Boolean).slice(0, words);
  if (parts.length < 6) return null;
  try {
    return new RegExp(parts.map(flexWord).join("\\s+"), "i");
  } catch {
    return null;
  }
}

function wordSet(value: string): Set<string> {
  return new Set(foldMatch(value).split(/\W+/).filter((word) => word.length > 3));
}

/** Share of the shorter passage's words that also appear in the other. */
function contentOverlap(section: string, replacement: string): number {
  const left = wordSet(section);
  const right = wordSet(replacement);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

/** A quote joined with "..." still names a real span when each piece is in the section. */
function ellipsisSpan(section: string, excerpt: string): { start: number; end: number } | null {
  const parts = excerpt
    .split(/\s*(?:\.{3}|…)\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 12);
  if (parts.length < 2) return null;
  let searchFrom = 0;
  let start = -1;
  let end = -1;
  for (const part of parts) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(part.split(/\s+/).map(flexWord).join("\\s+"), "i");
    } catch {
      return null;
    }
    const found = pattern.exec(section.slice(searchFrom));
    if (!found || found.index == null) return null;
    const at = searchFrom + found.index;
    if (start < 0) start = at;
    end = at + found[0].length;
    searchFrom = end;
  }
  if (start < 0 || end <= start) return null;
  return { start, end };
}

const REPEAT_ATTRIBUTION =
  /\b(?:parents? report|they describe|on parent account|parents? note|parents? describe|they report)\b/gi;

function attributionCount(text: string): number {
  const matches = text.match(REPEAT_ATTRIBUTION);
  REPEAT_ATTRIBUTION.lastIndex = 0;
  return matches?.length ?? 0;
}

function observationReframeIsRepetitive(section: string, replacement: string): boolean {
  const base = section.trim();
  const next = replacement.trim();
  if (!base || !next) return true;
  if (attributionCount(next) - attributionCount(base) >= 3) return true;
  return next.length > Math.round(base.length * 1.6) && next.length > base.length + 600;
}

/** A rewrite that restates the passage in a longer, repeated voice. */
export function replacementIsInflated(section: string, replacement: string): boolean {
  const base = section.trim();
  const next = replacement.trim();
  if (!next) return false;
  if (!base) return next.length > 320;
  if (next.length > base.length + 320) return true;
  if (next.length > Math.round(base.length * 1.4) && next.length > base.length + 100) return true;
  return attributionCount(next) - attributionCount(base) >= 2;
}

function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [];
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** The model returned the section again, not a one-line correction. */
function looksLikeSectionRewrite(section: string, revised: string): boolean {
  const base = section.trim();
  const next = revised.trim();
  if (base.length < 180 || next.length < 280) return false;
  if (next.length < Math.round(base.length * 0.55)) return false;
  return contentOverlap(base, next) >= 0.4;
}

/**
 * When a suggestion restates the section, keep only the sentences that actually changed.
 * A restyle of the whole section is not a fix.
 */
export function localSentenceEdit(
  section: string,
  revised: string
): { find: string; replace: string } | null {
  if (!looksLikeSectionRewrite(section, revised)) return null;
  const left = splitSentences(section.trim());
  const right = splitSentences(revised.trim());
  if (left.length < 2 || right.length < 2) return null;

  const rightFold = right.map((sentence) => foldMatch(sentence));
  let cursor = 0;
  const missing: number[] = [];
  const anchors: { leftIndex: number; rightIndex: number }[] = [];
  for (let i = 0; i < left.length; i++) {
    const want = foldMatch(left[i]!);
    let found = -1;
    for (let j = cursor; j < rightFold.length; j++) {
      if (rightFold[j] === want) {
        found = j;
        break;
      }
    }
    if (found < 0) missing.push(i);
    else {
      anchors.push({ leftIndex: i, rightIndex: found });
      cursor = found + 1;
    }
  }
  if (missing.length === 0 || missing.length > 2) return null;
  if (missing[missing.length - 1]! - missing[0]! !== missing.length - 1) return null;

  const start = missing[0]!;
  const end = missing[missing.length - 1]! + 1;
  const prevAnchor = [...anchors].reverse().find((anchor) => anchor.leftIndex < start);
  const nextAnchor = anchors.find((anchor) => anchor.leftIndex >= end);
  const rightStart = prevAnchor ? prevAnchor.rightIndex + 1 : 0;
  const rightEnd = nextAnchor ? nextAnchor.rightIndex : right.length;
  const find = left.slice(start, end).join(" ").trim();
  const replace = right.slice(rightStart, rightEnd).join(" ").trim();
  if (!find || !replace || foldMatch(find) === foldMatch(replace)) return null;
  if (replace.length > 420) return null;
  if (replace.length > find.length + 160 && replace.length > Math.round(find.length * 1.45)) return null;
  return { find, replace };
}

function sentenceContaining(section: string, excerpt: string): string | null {
  const head = foldMatch(excerpt).slice(0, 64);
  if (head.length < 18) return null;
  const probe = head.slice(0, 48);
  for (const sentence of splitSentences(section)) {
    if (foldMatch(sentence).includes(probe)) return sentence;
  }
  return null;
}

/** The smallest change Use this fix is allowed to write. Full-section rewrites are dropped. */
export function resolveReviewFix(section: string, finding: ReviewFinding): ReviewApplyHint | null {
  const hint = engineApplyHint(finding);
  if (!hint) return null;
  const replacement = hint.replace.trim();
  if (!replacement) return null;

  if (hint.mode === "replace_opening_sentence") return { ...hint, replace: replacement };
  if (hint.mode === "insert_paragraph") {
    if (replacement.length > 420) return null;
    return { ...hint, replace: replacement };
  }

  const local = localSentenceEdit(section, replacement);
  if (local) return { mode: "replace_all_in_section", find: local.find, replace: local.replace };
  if (looksLikeSectionRewrite(section, replacement)) return null;

  if (replacement.length > 420) {
    const excerpt = (hint.find || finding.evidenceExcerpt || "").trim();
    const located = sentenceContaining(section, excerpt);
    const shortFix = splitSentences(replacement).slice(0, 2).join(" ").trim();
    if (
      located &&
      shortFix &&
      shortFix.length <= 420 &&
      shortFix.length <= located.length + 160 &&
      foldMatch(located) !== foldMatch(shortFix)
    ) {
      return { mode: "replace_all_in_section", find: located, replace: shortFix };
    }
    return null;
  }

  return { ...hint, replace: replacement };
}

/** Text shown as the suggested fix. Empty when the only offer is a section rewrite. */
export function suggestedFixText(section: string, finding: ReviewFinding): string {
  if (finding.kind === "observation_source") {
    return finding.suggestedEdit?.trim() || engineApplyHint(finding)?.replace.trim() || "";
  }
  if (!section.trim()) {
    const raw = (finding.suggestedEdit || engineApplyHint(finding)?.replace || "").trim();
    const short = splitSentences(raw).slice(0, 2).join(" ").trim();
    if (!short || MANUAL_INSTRUCTION.test(short) || short.length > 420) return "";
    return short;
  }
  return resolveReviewFix(section, finding)?.replace.trim() ?? "";
}

/**
 * Write the Texlex alternative into a section.
 * A suggestion that restates the section is reduced to the sentences that changed.
 * A restyle of the whole section is not written.
 */
export function placeReviewAlternative(section: string, finding: ReviewFinding): string | null {
  if (!section.trim() && finding.kind !== "observation_source") {
    const raw = (finding.suggestedEdit || engineApplyHint(finding)?.replace || "").trim();
    const short = splitSentences(raw).slice(0, 2).join(" ").trim();
    if (!short || MANUAL_INSTRUCTION.test(short) || short.length > 420) return null;
    return short;
  }
  if (finding.kind === "observation_source") {
    const hint = engineApplyHint(finding);
    const replacement = hint?.replace.trim() ?? "";
    if (!replacement || observationReframeIsRepetitive(section, replacement)) return null;
    return replacement;
  }

  const hint = resolveReviewFix(section, finding);
  if (!hint) return null;
  const replacement = hint.replace.trim();
  if (!replacement) return null;
  if (replacementIsInflated(section, replacement)) return null;
  if (foldMatch(section) === foldMatch(replacement)) return null;

  if (hint.mode === "insert_paragraph" || hint.mode === "replace_opening_sentence") {
    const next = applyReviewHintToText(section, hint);
    return next === section ? null : next;
  }

  const excerpt = (hint.find || finding.evidenceExcerpt || "").trim();
  if (!excerpt) {
    const next = applyReviewHintToText(section, hint);
    return next === section ? null : next;
  }

  const direct = applyReviewHintToText(section, {
    mode: "replace_all_in_section",
    find: excerpt,
    replace: replacement,
  });
  if (direct !== section) return direct;

  const pattern = openingPattern(excerpt, 14);
  if (pattern) {
    const found = pattern.exec(section);
    if (found && found.index != null) {
      const next = `${section.slice(0, found.index)}${replacement}${section.slice(found.index + found[0].length)}`;
      if (next !== section) return next;
    }
  }

  const span = ellipsisSpan(section, excerpt);
  if (!span) return null;
  const spanned = `${section.slice(0, span.start)}${replacement}${section.slice(span.end)}`;
  return spanned === section ? null : spanned;
}
