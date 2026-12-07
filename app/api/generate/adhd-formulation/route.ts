import { NextRequest } from "next/server";
import { anthropic, MODELS } from "@/lib/anthropic-client";
import { polishReportProse } from "@/lib/texlex-pdf-sanitize";
import { criticRewriteIsOverkill } from "@/lib/voice/texlex-voice-critic";
import {
  ADHD_FORMULATION_CRITIC_STYLE_GUIDANCE,
  ADHD_FORMULATION_SYSTEM_PROMPT,
} from "@/app/asd-engine/adhd-formulation";
import {
  createCollateralPass1Message,
  type CollateralPdfDocumentInput,
} from "@/lib/collateral/collateral-pdf-message";

const FORMULATION_MAX_OUTPUT_TOKENS = 1000;

export const runtime = "nodejs";
export const maxDuration = 120;

type ClinicianLock = {
  childName?: string;
  chronologicalAge?: string;
  ageYears?: number;
  yearLevel?: string;
  school?: string;
  parent1?: string;
  parent2?: string;
  parent1Relationship?: string;
  parent2Relationship?: string;
  attendingParents?: string[];
  assessmentDate?: string;
  assessmentModality?: string;
  divaState?: "positive" | "negative" | "not-administered" | string;
  presentation?: string | null;
  severityStated?: string | null;
  criteriaStates?: Record<string, string>;
  inattentionMet?: number;
  inattentionTotal?: number;
  hyperactivityMet?: number;
  hyperactivityTotal?: number;
  threshold?: number;
};

type AdhdFormulationRequestBody = {
  prompt?: string;
  clientName?: string;
  rawNotes?: string;
  clinicianLock?: ClinicianLock;
  collateralPdfDocuments?: Array<{
    id: string;
    filename: string;
    category?: string;
    data: string;
  }>;
  collateralSummary?: string;
};

type CriticApiResponse = {
  rewrittenContent: string;
  modelUsed: string;
  criticPassed: boolean;
  fallbackToDraft: boolean;
  error: string | null;
};

function isVoiceCriticEnabled(): boolean {
  return process.env.TEXLEX_VOICE_CRITIC_ENABLED !== "false";
}

function internalApiOrigin(req: NextRequest): string {
  if (process.env.TEXLEX_INTERNAL_BASE_URL) {
    return process.env.TEXLEX_INTERNAL_BASE_URL.replace(/\/$/, "");
  }
  if (process.env.VERCEL_URL) return "https://" + process.env.VERCEL_URL;
  return req.nextUrl.origin;
}

function normalisePdfDocuments(raw: unknown): CollateralPdfDocumentInput[] {
  if (!Array.isArray(raw)) return [];
  const out: CollateralPdfDocumentInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const data = typeof o.data === "string" ? o.data.trim() : "";
    const id = typeof o.id === "string" ? o.id : "";
    const filename = typeof o.filename === "string" ? o.filename : "Collateral PDF";
    if (!data || !id) continue;
    out.push({
      id,
      filename,
      category: typeof o.category === "string" ? o.category : undefined,
      data,
    });
  }
  return out;
}

function presentationForLock(lock: ClinicianLock): string {
  if (lock.divaState === "negative") return "ADHD not met (no ADHD presentation assigned)";
  if (lock.divaState === "not-administered") return "Held open";
  return lock.presentation ?? "Held open";
}

function formatClinicianLockBlock(lock: ClinicianLock | undefined): string {
  if (!lock) return "";
  const met = lock.criteriaStates
    ? Object.entries(lock.criteriaStates)
        .filter(([, state]) => state === "met")
        .map(([code]) => code)
        .sort()
        .join(", ")
    : "";
  const outcomeRules =
    lock.divaState === "negative"
      ? [
          "- Young DIVA-5 Negative structure (match exemplar quality, not exemplar wording):",
          "  (1) Open: evidence does not support ADHD; insufficient IA/HI against DSM-5; not a pervasive, developmentally persistent primary attentional pattern. No held open. No hedging.",
          "  (2) Elevated scales: acknowledge as perceived symptom burden, not diagnosis; not substantiated on structured interview against DSM-5; distinguish behavioural concern from diagnostic threshold. Represent domains accurately; do not invent illegibility.",
          "  (3) Positive reformulation: what the presentation is more consistent with, grounded in case evidence (including the child's account).",
          "  (4) Learning contributors where relevant; state what needs formal assessment.",
          "  (5) ASD differential: observations, why threshold not met, not supported.",
          "  (6) Integrative close: best conceptualisation and clinical priority (clarify mechanisms, do not attribute to unsupported neurodevelopmental diagnosis).",
        ]
      : lock.divaState === "not-administered"
        ? [
            "- Young DIVA-5 Not administered: ADHD remains held open. This is the only genuinely open/deferred ADHD outcome. Do not affirm ADHD.",
            "- Scales quantify perceived burden only; close with what assessment is required before a position can be taken.",
          ]
        : [
            "- Young DIVA-5 Positive structure: sentence one is the clinical lock opening, reproduced verbatim; weave supporting evidence (no scale recitation); address differentials once; close with outstanding questions. State what remains to be clarified or monitored. Do not restate the diagnosis, the presentation, or the pathway status.",
          ];

  return [
    "CLINICIAN LOCK (authoritative and non-overridable for this generation):",
    `- Name: ${lock.childName || "[not provided]"}`,
    `- Age: ${lock.chronologicalAge || (lock.ageYears != null ? `${lock.ageYears} years` : "[not provided]")}`,
    `- Year level: ${lock.yearLevel?.trim() || "[not provided]"}`,
    `- School: ${
      lock.school?.trim() ? `"${lock.school.trim()}"` : "[not provided]"
    } (FIXED STRING; copy character-for-character; never correct spelling or expand)`,
    `- Parent 1: ${
      lock.parent1?.trim() ? `"${lock.parent1.trim()}"` : "[not provided]"
    } (FIXED STRING; never substitute e.g. Eleanor for Elena)`,
    `- Parent 2: ${lock.parent2?.trim() ? `"${lock.parent2.trim()}"` : "[not provided]"}`,
    `- Attending parents: ${
      Array.isArray(lock.attendingParents) && lock.attendingParents.length
        ? lock.attendingParents.join(", ")
        : "[not specified]"
    }`,
    `- Assessment date: ${lock.assessmentDate?.trim() || "[not provided]"}`,
    `- Assessment modality: ${lock.assessmentModality?.trim() || "[not provided]"}`,
    `- Young DIVA-5 outcome: ${lock.divaState || "[not provided]"}`,
    `- Presentation: ${presentationForLock(lock)}`,
    `- Severity stated: ${lock.severityStated || "[not provided]"}`,
    `- Inattention met: ${lock.inattentionMet ?? 0} of ${lock.inattentionTotal ?? 9} (threshold ${lock.threshold ?? "?"})`,
    `- Hyperactivity met: ${lock.hyperactivityMet ?? 0} of ${lock.hyperactivityTotal ?? 9} (threshold ${lock.threshold ?? "?"})`,
    `- Criteria marked met: ${met || "none"}`,
    "",
    "Rules:",
    "- Never contradict the clinician lock on Young DIVA-5 outcome, criterion counts, presentation, age, year level, or school.",
    "- Do not claim a Young DIVA-5 was completed unless divaState is positive or negative as entered; if not-administered, say it was not administered.",
    ...outcomeRules,
    "- Do not invent teacher names, dates, ages, year levels, onset timings, or instrument outcomes.",
    "- Use parent and client names exactly as locked (quoted FIXED STRINGS). Never substitute a similar-sounding name (Eleanor for Elena is forbidden).",
    "- Use the school name exactly as locked. Never correct spelling or add Primary School/College unless those characters are in the lock.",
    "- Where a date, age, or onset is not in the lock, notes, or documents, omit it or state it is not available.",
    "- Do not add further-review / paediatric-enquiry deferrals unless the clinician explicitly wrote them in notes or recommendation shorthand.",
    "- Do not contradict settled findings (e.g. do not recommend sensory review when notes record no sensory concerns).",
    "- Pathway status is not part of this section. Do not describe the assessment as consensus based, preliminary, or subject to ratification.",
    "- Render the clinician's judgement only; do not substitute monitoring, caution, or recommendation language the clinician did not enter.",
    "- Do not invent recommendation items, assessment batteries, or timelines in the formulation.",
    "- Uploaded PDFs inform one collateral sentence in the formulation. Do not quote scores or transcribe forms. Do not use them to override the clinician lock.",
    "- If documents conflict with the lock, note the discrepancy for reconciliation; the lock remains the stated position.",
    "- Represent legible scale content accurately; do not claim partial illegibility when scores are readable.",
  ].join("\n");
}

async function invokeCritic(
  req: NextRequest,
  draft: string,
  caseContext: {
    clientName: string;
    rawNotes: string;
  }
): Promise<CriticApiResponse> {
  const origin = internalApiOrigin(req);
  const res = await fetch(origin + "/api/generate/critic", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: req.headers.get("cookie") ?? "",
    },
    body: JSON.stringify({
      sectionType: "formulation",
      draftContent: draft,
      caseContext,
      styleGuidance: ADHD_FORMULATION_CRITIC_STYLE_GUIDANCE,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 400);
    console.error("[Texlex] ADHD formulation critic HTTP error:", res.status, detail);
    return {
      rewrittenContent: draft,
      modelUsed: "critic-unavailable",
      criticPassed: false,
      fallbackToDraft: true,
      error: "Critic API call failed: HTTP " + res.status,
    };
  }
  return (await res.json()) as CriticApiResponse;
}

export async function POST(req: NextRequest) {
  try {
    let body: AdhdFormulationRequestBody;
    try {
      body = (await req.json()) as AdhdFormulationRequestBody;
    } catch {
      return new Response(
        JSON.stringify({
          error:
            "The formulation request was too large to read. Large scans are left out; generate again.",
        }),
        { status: 413, headers: { "Content-Type": "application/json" } }
      );
    }

    if (!body.prompt || body.prompt.trim().length < 20) {
      return new Response(
        JSON.stringify({ error: "ADHD formulation prompt required" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    if (!process.env.ANTHROPIC_API_KEY) {
      return new Response(
        JSON.stringify({ error: "ANTHROPIC_API_KEY is not configured" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const pdfs = normalisePdfDocuments(body.collateralPdfDocuments);
    const lockBlock = formatClinicianLockBlock(body.clinicianLock);
    const notes = typeof body.rawNotes === "string" ? body.rawNotes.trim().slice(0, 12000) : "";
    const collateralSummary =
      typeof body.collateralSummary === "string" ? body.collateralSummary.trim().slice(0, 6000) : "";
    const promptText = [
      lockBlock,
      notes
        ? `RAW CLINICAL NOTES\nThese notes are the clinical record. Write from them. Do not invent beyond them and the clinician lock.\n\n${notes}`
        : "",
      collateralSummary
        ? `COLLATERAL SUMMARY (already written as its own section)\nUse this only so that one clinical sentence stays accurate. Do not restate scores, informants, or the analysis.\n\n${collateralSummary}`
        : "",
      body.prompt,
      pdfs.length
        ? "Attached collateral PDFs are the source behind the collateral summary. Do not transcribe them into the formulation. One clinical sentence on whether they converge, fall short, or diverge. They must not override the clinician lock on Young DIVA-5, criterion counts, presentation, age, year level, or school. Do not invent teacher names or other identifiers not clearly present in the documents or notes."
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    let draft = "";
    if (pdfs.length > 0) {
      const pass1 = await createCollateralPass1Message(anthropic, {
        model: MODELS.SONNET,
        maxTokens: FORMULATION_MAX_OUTPUT_TOKENS,
        systemPrompt: ADHD_FORMULATION_SYSTEM_PROMPT,
        userPromptText: promptText,
        pdfs,
      });
      draft = pass1.message.content
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("\n")
        .trim();
    } else {
      const pass1 = await anthropic.messages.create({
        model: MODELS.SONNET,
        max_tokens: FORMULATION_MAX_OUTPUT_TOKENS,
        system: ADHD_FORMULATION_SYSTEM_PROMPT,
        messages: [{ role: "user", content: promptText }],
      });
      draft = pass1.content
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("\n")
        .trim();
    }

    if (!draft) {
      return new Response(
        JSON.stringify({ error: "Generation produced no text" }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }

    let finalText = draft;
    let criticPassed = false;
    let modelUsed = MODELS.SONNET as string;

    if (isVoiceCriticEnabled()) {
      const critic = await invokeCritic(req, draft, {
        clientName: body.clientName ?? body.clinicianLock?.childName ?? "",
        rawNotes: body.rawNotes ?? "",
      });
      const rewritten = critic.rewrittenContent || draft;
      finalText = criticRewriteIsOverkill(draft, rewritten) ? draft : rewritten;
      criticPassed = critic.criticPassed && finalText !== draft;
      modelUsed = critic.criticPassed ? critic.modelUsed : (MODELS.SONNET as string);
    }

    return new Response(
      JSON.stringify({ text: polishReportProse(finalText), criticPassed, modelUsed }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error("[Texlex] ADHD formulation error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Generation failed" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
