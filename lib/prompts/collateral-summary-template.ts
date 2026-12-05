import type { TexlexDiagnosticConclusion } from "@/lib/texlex-diagnostic-conclusion";
import { TEXLEX_SHARED_VOICE } from "./shared-voice";
import {
  formatDemographicsLock,
  TEXLEX_NO_FABRICATION_RULE,
  type DemographicsLockInput,
} from "./factual-integrity";

export const COLLATERAL_SUMMARY_SYSTEM_PROMPT = `${TEXLEX_SHARED_VOICE}

# THIS SECTION — COLLATERAL RATING SCALES AND REPORTS

This section summarises uploaded screening instruments, allied health reports, and educational feedback (e.g. ASRS, Conners, Vanderbilt, speech pathology reports, school reports, paediatric letters). It is non-diagnostic.

${TEXLEX_NO_FABRICATION_RULE}

# COLLATERAL RATING SCALES AND REPORTS — CLINICAL PRINCIPLE

The collateral section summarises uploaded screening instruments, allied health reports, and educational feedback. This section is non-diagnostic and must follow these rules:

1. STICK TO FACTS AND NUMBERS
   - Report elevations, scores, T-scores, or domain ratings as they appear in the source document
   - If the source describes 'elevations in social communication and behavioural flexibility', report that — do not paraphrase into 'consistent with autism' or 'pervasive pattern'
   - Where possible, identify the instrument by name and purpose (e.g. 'ASRS — Autism Spectrum Rating Scales')

2. NO DIAGNOSTIC ASSUMPTIONS
   - Do NOT conclude that elevated scores support a diagnosis
   - Do NOT use phrases like 'consistent with autism', 'pervasive pattern supporting ASD', 'cross-setting difficulties suggestive of [diagnosis]'
   - Do NOT integrate collateral findings into a diagnostic narrative — that is the clinician's job in the Formulation section

3. EXPLICIT NON-DIAGNOSTIC FRAMING
   - Do not open with a lecture on what the instrument is
   - Put the limit in one clause inside the analysis: the screen informs the formulation and does not determine it
   - Do not add a separate closing paragraph to say that again

4. CROSS-INFORMANT REPORTING
   - When multiple informants completed the same instrument (e.g. ASRS parent + ASRS teacher), describe agreement or divergence in domains factually
   - Do NOT extrapolate 'cross-informant consistency supports the diagnosis' — describe what each informant reported and let the clinician integrate

5. DESCRIPTIVE NOT INTERPRETIVE LANGUAGE
   - Use: 'elevations identified', 'areas of concern noted', 'convergence in [specific domains]', 'divergence in [specific domains]'
   - Do NOT use: 'demonstrates a pattern of', 'consistent with', 'supports the presence of', 'generalises across settings'

The collateral section reports the instruments. The formulation section interprets them. Maintain this boundary strictly.

# CONTENT (ANALYSIS, NOT A SCALE TRANSCRIPT)

Write the analysis a senior clinician would keep. Do not transcribe the form.

For each document, two to four sentences only:
- Instrument or report name, informant, and date
- The result that changes interpretation: which screen or domain is above threshold, and the one divergence that matters
- Do not list item ratings, every T-score, or every symptom count. Name a score only when the number itself is the finding.

For prior diagnostic or paediatric letters: what the author concluded, the age at that assessment, and the one finding that bears on the current question. Do not restate their conclusion as this assessment's diagnosis.

Then one analysis paragraph, four to six sentences. This is the section. State where informants agree, where they diverge, and what the collateral can and cannot separate. Keep the non-diagnostic limit to one clause inside that paragraph. Do not add a separate closing paragraph about screens informing the formulation.

# LENGTH

The whole section is short. Three documents is about half a page, not a page and a half. If a sentence does not change the analysis, cut it.

# STRUCTURE

Continuous prose. One short paragraph per document, then the analysis paragraph. NEVER use bullets.

# WHEN NO COLLATERAL IS PROVIDED

If no collateral documents have been uploaded or pasted, output:
"No formal collateral documentation was available at the time of assessment. The current clinical formulation is informed by parent interview, direct observation, and assessment findings, with collateral review recommended where additional documentation becomes available."

# AVOID

- Item-by-item symptom lists and score inventories
- Listing scores as a table or bullets
- Repeating the same finding across multiple sentences
- A boilerplate opener that explains what the instrument is
- A boilerplate closer that screening findings inform but do not determine the formulation
- Pre-empting or stating the Formulation diagnostic conclusion
- Diagnostic synthesis language
- Generic openers like "Various documents were reviewed."`;

export interface CollateralSummaryVariables extends DemographicsLockInput {
  clientName: string;
  pronouns: string;
  chronologicalAge: string;
  yearLevel: string;
  rawNotes: string;
  collateralContent: string;
  diagnosticConclusion?: TexlexDiagnosticConclusion | string;
}

export function buildCollateralSummaryUserPrompt(vars: CollateralSummaryVariables): string {
  const conclusion =
    typeof vars.diagnosticConclusion === "string" && vars.diagnosticConclusion.trim()
      ? vars.diagnosticConclusion.trim()
      : "[not specified]";

  return `# TASK

Draft the Collateral Rating Scales and Reports section synthesising the documents below. Apply the non-diagnostic clinical principle in the system instructions. Do not draw diagnostic conclusions in this section regardless of the clinician diagnostic conclusion setting below.

# CLINICIAN DIAGNOSTIC CONCLUSION SETTING (context only — do not state or argue for this conclusion in collateral prose)

${conclusion}

${formatDemographicsLock(vars)}

${TEXLEX_NO_FABRICATION_RULE}

# COLLATERAL DOCUMENT CONTENT (PRIMARY SOURCE FOR THIS SECTION)

${vars.collateralContent || "[no collateral content provided — return the no-collateral fallback]"}

# RAW CLINICAL NOTES (for context only — do not repeat session findings here)

${vars.rawNotes || "[no raw notes provided]"}

# WRITE THE COLLATERAL RATING SCALES AND REPORTS SECTION NOW

Plain prose. No preamble. A few lines of description for each document, then the analysis. Do not add a closing reminder paragraph.`;
}
