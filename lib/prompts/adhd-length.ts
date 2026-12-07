/** ADHD report length locks. Applied only when the request says pathway "adhd". */

export type AdhdNarrativeLengthSection = "presenting" | "emotional" | "collateral";

const LOCKS: Record<AdhdNarrativeLengthSection, { tokens: number; text: string }> = {
  presenting: {
    tokens: 780,
    text: `ADHD LENGTH LOCK
This is an ADHD report. This overrides the shared three-paragraph architecture for this section.
200 to 400 words. One or two paragraphs only. Do not start a third paragraph.
Keep the pathway, the concerns that brought the client, prior supports, and the client's own perspective when the notes contain them. Cut milestone detail and criterion observations.
If the notes are thin, stay shorter. Do not drop an evidenced concern to stay under 400 words. Shorten the sentence instead.`,
  },
  emotional: {
    tokens: 720,
    text: `ADHD LENGTH LOCK
This is an ADHD report.
100 to 300 words. At most three short paragraphs.
Keep each distinct pattern the notes record: regulation, mood, behaviour, sensory, sleep. One example is enough for a pattern. Do not list every instance of the same pattern, and do not add a paragraph that points forward to later criteria.
If little was recorded, one short paragraph is enough. Do not drop a pattern that is in the notes to stay under 300 words.`,
  },
  collateral: {
    tokens: 700,
    text: `ADHD LENGTH LOCK
This is an ADHD report. This overrides any longer account of the documents.
At most 320 words. Two to four sentences for each supplied document, then one analysis paragraph. Do not skip a supplied document.
Keep the instrument, who completed it, and the result that changes the reading, including one material divergence. Do not transcribe item ratings or subscale lists. Name a number only when the number is the finding.
Do not drop that result to stay under 320 words. Cut the repeated scores instead.`,
  },
};

export function adhdNarrativeLength(section: AdhdNarrativeLengthSection): {
  tokens: number;
  text: string;
} {
  return LOCKS[section];
}

export function isAdhdPathway(body: { pathway?: unknown }): boolean {
  return body.pathway === "adhd";
}
