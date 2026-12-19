"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ExpandingTextarea } from "@/components/expanding-textarea";
import { cn } from "@/lib/utils";
import {
  TexlexReportHeader,
  type TexlexPdfBusyMode,
} from "@/app/asd-engine/report/components/TexlexReportHeader";
import { TexlexSendDrawer } from "@/app/asd-engine/report/components/TexlexSendDrawer";
import { parseCorrespondence, type CorrespondenceRecord } from "@/app/asd-engine/report/components/TexlexSendPanel";
import type { ClinikoBaseline, ClinikoDraftState } from "@/lib/texlex-cliniko-sync";
import { practiceApiBase, practiceLabel, readStoredPracticeSource } from "@/lib/practice-source";
import {
  clearEngineActiveDraftPointer,
  clearLocalEngineDraft,
  draftMatchesStorageKey,
  engineLocalDraftKey,
  formatLocalDraftClockTime,
  readEngineActiveDraftKey,
  readLocalEngineDraft,
  writeLocalEngineDraft,
} from "@/lib/engine-draft-storage";
import {
  fetchReportStateForEngine,
  formatDraftSavedAgo,
  saveReportStateForEngine,
} from "@/lib/texlex-report-state";
import { ClinikoIntakeCard } from "../../asd-engine/report/components/ClinikoIntakeCard";
import { TexlexScribe } from "../../asd-engine/report/components/TexlexScribe";
import {
  CollateralDocumentsUpload,
  migrateCollateralDocsFromStorage,
  serialiseCollateralDocsForStorage,
  type CollateralDoc,
} from "../../asd-engine/report/components/CollateralDocumentsUpload";
import { NewReportConfirmModal } from "../../asd-engine/report/components/NewReportConfirmModal";
import { SavedDraftsByName } from "../../asd-engine/report/components/SavedDraftsByName";
import { TexlexPdfPreviewPane } from "../../asd-engine/report/components/TexlexPdfPreviewPane";
import { TexlexReportImport } from "../../asd-engine/report/components/TexlexReportImport";
import { TexlexSectionHeading } from "../../asd-engine/report/components/TexlexSectionHeading";
import { AdhdReportSidebarNav } from "./components/AdhdReportSidebarNav";
import { clearTexlexSectionOpenState } from "@/app/asd-engine/report/components/TexlexCollapsibleSection";
import type { NamedDraftHit } from "@/lib/texlex-draft-name-search";
import type { TexlexImportedReport } from "@/lib/texlex-report-import/types";
import { finalizeImportedReport } from "@/lib/texlex-report-import/scrub-content";
import { ADHD_CRITERIA } from "../../asd-engine/adhd-engine-core";
import {
  useAdhdEnginePipeline,
  type AdhdClinicianInput,
  type AdhdCriterionState,
  type DivaState,
} from "../../asd-engine/adhd-pipeline";
import { formatExpandedRecommendations, parseRecommendationShorthand } from "../../asd-engine/adhd-recommendations";
import type { PatientDetails as AsdPatientDetails } from "../../asd-engine/report/page";
import {
  buildCollateralManifestForApi,
  buildCollateralPdfPayload,
  formatOmittedCollateralNotice,
} from "@/lib/collateral/collateral-docs-client";
import {
  collateralDocNeedsPdfBytes,
  importClinikoAttachmentsIntoCollateral,
  mergeImportedCollateralDocs,
} from "@/lib/collateral/import-cliniko-attachments";
import {
  extractClientDemographicsFromNotes,
  fillEmptyClientFields,
} from "@/lib/client-demographics-from-notes";
import { TEXLEX_LIMITATIONS } from "@/app/asd-engine/report/constants/texlexBoilerplate";
import {
  resolveTexlexPublicAsset,
  resolveTexlexSignatureSrc,
  TEXLEX_LOGO_PATH,
} from "@/app/asd-engine/report/pdf/assets";
import {
  safeFilenamePart,
  clientFirstName,
  computeChronologicalAge,
  downloadBlob,
} from "@/app/asd-engine/report/pdf/utils";
import { TEXLEX_SIGNATURE } from "@/app/asd-engine/report/constants/texlexBoilerplate";
import {
  TEXLEX_SECTION_CONTAINER_CLASS,
  TEXLEX_SECTION_CONTENT_CLASS,
} from "@/app/asd-engine/report/constants/texlexSectionSurface";
import { TexlexFinalizeReviewPanel } from "@/app/asd-engine/report/components/TexlexFinalizeReviewPanel";
import type { LetterKind, LetterMergeFields, ReferralDoctor } from "@/lib/texlex-comms/letters";
import { parseRecipientList, parseReferralContact } from "@/lib/texlex-comms/letters";
import { buildAdhdReviewSections } from "@/lib/texlex-finalize-review/assemble-corpus";
import { placeReviewAlternative } from "@/lib/texlex-finalize-review/apply-minimal";
import {
  computeReviewSummary,
  type ReviewFinding,
  type ReviewRun,
} from "@/lib/texlex-finalize-review/types";
import type { AdhdPdfDraft, AssessmentModality } from "./pdf/types";

type AttendingParent = "mother" | "father";

function possessiveFromPronouns(pronouns: string): string {
  const p = pronouns.trim().toLowerCase();
  if (p.includes("she") || p.includes("her")) return "her";
  if (p.includes("they") || p.includes("them")) return "their";
  return "his";
}

function formatAttendingParentsPhrase(
  attending: AttendingParent[],
  pronouns: string
): string {
  const poss = possessiveFromPronouns(pronouns);
  const hasMother = attending.includes("mother");
  const hasFather = attending.includes("father");
  if (hasMother && hasFather) return `${poss} mother and father`;
  if (hasMother) return `${poss} mother`;
  if (hasFather) return `${poss} father`;
  return "";
}

function modalityLabel(modality: AssessmentModality): string {
  if (modality === "in-clinic") return "In-clinic";
  if (modality === "virtual") return "Virtual (video)";
  return "";
}

export type PatientDetails = {
  clientName: string;
  parent1: string;
  parent2: string;
  parent1Relationship: string;
  parent2Relationship: string;
  dob: string;
  referringPractitioner: string;
  referringPractitionerType: string;
  referringPractitionerEmail: string;
  parentEmail: string;
  parent2Email: string;
  assessmentType: string;
  school: string;
  reportDate: string;
  yearLevel: string;
  assessor: string;
  phone: string;
  address: string;
  pronouns: string;
  assessmentDates: string[];
};

const DEFAULT_ASSESSOR =
  "Vishal Maharaj, Registered Psychologist, PSY0001579010, Azure Mind";

const AUTO_SAVE_DEBOUNCE_MS = 1500;

const INPUT_CLASS =
  "flex h-auto min-h-11 w-full border-0 border-b border-[#2c455f] bg-transparent px-0 py-2 text-[23px] leading-[1.55] text-[#f4f8fc] shadow-none outline-none placeholder:text-[#7e95ab] focus-visible:border-[#b7d4f5] disabled:cursor-not-allowed disabled:opacity-50";

const NARRATIVE_SECTIONS = [
  {
    id: "presenting-concerns",
    label: "Presenting concerns",
    route: "/api/generate/presenting-concerns",
  },
  {
    id: "background-pregnancy-birth",
    label: "Background: pregnancy and birth",
    route: "/api/generate/background-pregnancy-birth",
  },
  {
    id: "background-early-development",
    label: "Background: early development",
    route: "/api/generate/background-early-development",
  },
  {
    id: "background-educational-history",
    label: "Background: educational history",
    route: "/api/generate/background-educational-history",
  },
  {
    id: "background-emotional-behavioural-sensory",
    label: "Background: emotional, behavioural and sensory",
    route: "/api/generate/background-emotional-behavioural-sensory",
  },
  {
    id: "collateral-summary",
    label: "Collateral summary",
    route: "/api/generate/collateral-summary",
  },
] as const;

/** Scribe option A: session transcript → these sections only (not collateral). */
const SESSION_NARRATIVE_SECTIONS = NARRATIVE_SECTIONS.filter(
  (s) => s.id !== "collateral-summary"
);

const PRESENTING_SECTION = NARRATIVE_SECTIONS[0]!;
const BACKGROUND_SECTIONS = NARRATIVE_SECTIONS.filter((s) =>
  s.id.startsWith("background-")
);
const COLLATERAL_SUMMARY_SECTION = NARRATIVE_SECTIONS.find(
  (s) => s.id === "collateral-summary"
)!;

const BACKGROUND_SUBLABELS: Record<string, string> = {
  "background-pregnancy-birth": "Pregnancy & birth",
  "background-early-development": "Early development",
  "background-educational-history": "Educational history",
  "background-emotional-behavioural-sensory": "Emotional, behavioural & sensory",
};

const PROSE_FIELD_CLASS = "min-h-[96px] text-[15px] leading-relaxed";

const SECTION_ANCHOR: Record<string, string> = {
  "collateral-summary": "collateral",
  formulation: "clinical-formulation",
};

function scrollReportSectionIntoView(sectionId: string) {
  if (typeof document === "undefined") return;
  const anchor = document.getElementById(SECTION_ANCHOR[sectionId] ?? sectionId);
  anchor?.scrollIntoView({ behavior: "smooth", block: "start" });
}

const RECOMMENDATIONS_SECTION = {
  id: "recommendations",
  label: "Recommendations",
  route: "/api/generate/adhd-recommendations",
} as const;

const SHARED_SECTIONS = [...NARRATIVE_SECTIONS, RECOMMENDATIONS_SECTION] as const;

type SectionId = (typeof SHARED_SECTIONS)[number]["id"];

function todayIso(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

function emptyPatientDetails(): PatientDetails {
  return {
    clientName: "",
    parent1: "",
    parent2: "",
    parent1Relationship: "",
    parent2Relationship: "",
    dob: "",
    referringPractitioner: "",
    referringPractitionerType: "",
    referringPractitionerEmail: "",
    parentEmail: "",
    parent2Email: "",
    assessmentType: "ADHD",
    assessmentDates: [],
    school: "",
    reportDate: todayIso(),
    yearLevel: "",
    assessor: DEFAULT_ASSESSOR,
    phone: "",
    address: "",
    pronouns: "",
  };
}

/** Fresh demographics after New report / Change patient — preserve assessor + report date only. */
function patientDetailsAfterNewReport(): PatientDetails {
  return {
    ...emptyPatientDetails(),
    assessor: DEFAULT_ASSESSOR,
    reportDate: todayIso(),
  };
}

function emptySectionGenerating(): Record<SectionId, boolean> {
  return {
    "presenting-concerns": false,
    "background-pregnancy-birth": false,
    "background-early-development": false,
    "background-educational-history": false,
    "background-emotional-behavioural-sensory": false,
    "collateral-summary": false,
    recommendations: false,
  };
}

function isAdhdDraftEffectivelyEmpty(args: {
  patientDetails: PatientDetails;
  cliniko: ClinikoDraftState | null;
  rawNotes: string;
  collateralDocs: CollateralDoc[];
  divaState: DivaState;
  criteriaStates: Record<string, AdhdCriterionState>;
  severityStated: string;
  asdActive: boolean;
  clinicianStatedFraming: string;
  mentalHealthFraming: string;
  mentalHealthGreenLight: boolean;
  recommendationShorthand: string;
  medicationWanted: boolean;
  assessmentDate: string;
  assessmentModality: AssessmentModality;
  attendingParents: AttendingParent[];
  formulation: string;
  sectionTexts: Record<SectionId, string>;
}): boolean {
  const {
    patientDetails,
    cliniko,
    rawNotes,
    collateralDocs,
    divaState,
    criteriaStates,
    severityStated,
    asdActive,
    clinicianStatedFraming,
    mentalHealthFraming,
    mentalHealthGreenLight,
    recommendationShorthand,
    medicationWanted,
    assessmentDate,
    assessmentModality,
    attendingParents,
    formulation,
    sectionTexts,
  } = args;

  if (cliniko) return false;
  if (rawNotes.trim()) return false;
  if (collateralDocs.length > 0) return false;
  if (divaState !== "not-administered") return false;
  if (Object.values(criteriaStates).some((state) => state !== "unset")) return false;
  if (severityStated.trim()) return false;
  if (asdActive) return false;
  if (clinicianStatedFraming.trim()) return false;
  if (mentalHealthFraming.trim()) return false;
  if (mentalHealthGreenLight) return false;
  if (recommendationShorthand.trim()) return false;
  if (medicationWanted) return false;
  if (assessmentDate.trim()) return false;
  if (assessmentModality) return false;
  if (attendingParents.length > 0) return false;
  if (formulation.trim()) return false;
  if (Object.values(sectionTexts).some((text) => text.trim())) return false;

  const d = patientDetails;
  if (
    d.clientName.trim() ||
    d.parent1.trim() ||
    d.parent2.trim() ||
    d.parent1Relationship.trim() ||
    d.parent2Relationship.trim() ||
    d.dob.trim() ||
    d.referringPractitioner.trim() ||
    d.referringPractitionerType.trim() ||
    d.referringPractitionerEmail.trim() ||
    d.parentEmail.trim() ||
    d.parent2Email.trim() ||
    d.school.trim() ||
    d.yearLevel.trim() ||
    d.phone.trim() ||
    d.address.trim() ||
    d.pronouns.trim()
  ) {
    return false;
  }

  return true;
}

function ageYearsFromDob(dob: string): number {
  if (!dob) return 0;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return 0;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const mo = now.getMonth() - d.getMonth();
  if (mo < 0 || (mo === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

function chronologicalAgeLabel(dob: string): string {
  const years = ageYearsFromDob(dob);
  if (!dob || years <= 0) return "";
  return `${years} years`;
}

async function streamSse(
  url: string,
  body: Record<string, unknown>,
  onDelta: (delta: string) => void,
  signal?: AbortSignal,
  onReplace?: (text: string) => void
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    const errorText = await response.text();
    let detail = errorText.slice(0, 800);
    try {
      const j = JSON.parse(errorText) as { error?: string };
      if (typeof j.error === "string") detail = j.error;
    } catch {
      /* keep raw body */
    }
    throw new Error(`Generation failed: ${detail}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") return;
      try {
        const parsed = JSON.parse(data) as {
          delta?: string;
          error?: string;
          content?: string;
          replaceContent?: boolean;
        };
        if (parsed.error) throw new Error(parsed.error);
        if (typeof parsed.content === "string" && onReplace) {
          onReplace(parsed.content);
          continue;
        }
        if (typeof parsed.delta === "string" && parsed.delta.length) {
          onDelta(parsed.delta);
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
}

/** SSE reader for ADHD recommendations (pass-1 stream + voice-critic final content). */
async function streamAdhdRecommendationsSse(
  url: string,
  body: Record<string, unknown>,
  onDelta: (delta: string) => void,
  onFinal: (content: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    const errorText = await response.text();
    let detail = errorText.slice(0, 800);
    try {
      const j = JSON.parse(errorText) as { error?: string };
      if (typeof j.error === "string") detail = j.error;
    } catch {
      /* keep raw body */
    }
    throw new Error(`Generation failed: ${detail}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let assembled = "";
  let finalContent = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") {
        onFinal((finalContent || assembled).trim());
        return;
      }
      try {
        const parsed = JSON.parse(data) as {
          delta?: string;
          error?: string;
          content?: string;
        };
        if (parsed.error) throw new Error(parsed.error);
        if (typeof parsed.delta === "string" && parsed.delta.length) {
          assembled += parsed.delta;
          onDelta(parsed.delta);
        }
        if (typeof parsed.content === "string") {
          finalContent = parsed.content;
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
  onFinal((finalContent || assembled).trim());
}

function buildAdhdEngineContextBlock(args: {
  presentation: string | null;
  inattentionMet: number;
  inattentionTotal: number;
  hyperactivityMet: number;
  hyperactivityTotal: number;
  threshold: number;
  severityStated: string;
  criteriaStates: Record<string, AdhdCriterionState>;
  divaState: DivaState;
}): string {
  const criterionLines = ADHD_CRITERIA.map((c) => {
    const state = args.criteriaStates[c.code] ?? "unset";
    return `- ${c.code} (${c.domain}): ${state}`;
  }).join("\n");

  return [
    `DIVA-5: ${args.divaState}`,
    `Presentation: ${args.presentation ?? "held open"}`,
    `Inattention criteria met: ${args.inattentionMet}/${args.inattentionTotal}`,
    `Hyperactivity/impulsivity criteria met: ${args.hyperactivityMet}/${args.hyperactivityTotal}`,
    `Threshold: ${args.threshold}`,
    `Severity stated: ${args.severityStated.trim() || "[not stated]"}`,
    "Criterion states:",
    criterionLines || "[none]",
  ].join("\n");
}

function CriterionRow({
  code,
  domain,
  label,
  state,
  onChange,
}: {
  code: string;
  domain: string;
  label: string;
  state: AdhdCriterionState;
  onChange: (s: AdhdCriterionState) => void;
}) {
  const title = domain.replace(new RegExp(`^${code}\\s+`), "");

  return (
    <div
      className={cn(
        "rounded-2xl border px-4 py-4 transition-colors sm:px-5",
        state === "met"
          ? "border-[#5a8f6a]/70 bg-[#143028]/70"
          : state === "not-met"
            ? "border-[#8a5a5a]/55 bg-[#2a1818]/35"
            : "border-[#2c455f] bg-[#12263a]/55"
      )}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="inline-flex min-w-[2.75rem] items-center justify-center rounded-md bg-[#0f1f30] px-2 py-1 text-[15px] font-semibold tracking-wide text-[#9fc3f2]">
              {code}
            </span>
            <p className="text-[20px] font-semibold leading-snug tracking-tight text-[#f4f8fc]">
              {title}
            </p>
          </div>
          <p className="text-[17px] leading-relaxed text-[#9eb2c6]">{label}</p>
        </div>
        <div
          className="grid w-full shrink-0 grid-cols-3 gap-2 sm:w-auto sm:min-w-[20rem]"
          role="group"
          aria-label={`${code} rating`}
        >
          {(
            [
              ["met", "Met"],
              ["not-met", "Not met"],
              ["unset", "Unset"],
            ] as const
          ).map(([opt, optLabel]) => (
            <button
              key={opt}
              type="button"
              onClick={() => onChange(opt)}
              className={cn(
                "rounded-xl border px-3 py-3 text-[16px] font-semibold transition-colors",
                state === opt
                  ? opt === "met"
                    ? "border-[#7eb98e] bg-[#1d4a34] text-[#e8f6ec]"
                    : opt === "not-met"
                      ? "border-[#c48a8a] bg-[#4a2828] text-[#f6e8e8]"
                      : "border-[#9fc3f2] bg-[#16324c] text-[#eaf1f8]"
                  : "border-[#2c455f] bg-[#0f1f30] text-[#b7c9db] hover:border-[#4a6a8a] hover:text-[#eaf1f8]"
              )}
            >
              {optLabel}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function DetailField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block space-y-1 text-base">
      <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">{label}</span>
      <input
        className={INPUT_CLASS}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

type AdhdSavedState = {
  engine?: string;
  patientDetails?: Partial<PatientDetails>;
  cliniko?: ClinikoDraftState | null;
  rawNotes?: string;
  divaState?: DivaState;
  criteriaStates?: Record<string, AdhdCriterionState>;
  severityStated?: string;
  asdActive?: boolean;
  clinicianStatedFraming?: string;
  mentalHealthFraming?: string;
  mentalHealthGreenLight?: boolean;
  recommendationShorthand?: string;
  medicationWanted?: boolean;
  assessmentDate?: string;
  assessmentModality?: AssessmentModality;
  attendingParents?: AttendingParent[];
  formulation?: string;
  sectionTexts?: Partial<Record<SectionId, string>>;
  sectionText?: Partial<Record<SectionId, string>>;
  collateralDocs?: unknown;
  lastSaved?: string;
  finalPackageReady?: boolean;
  finalizeReviewRuns?: ReviewRun[];
  referralContact?: ReferralDoctor | null;
  correspondence?: CorrespondenceRecord | null;
};

function adhdSavedStateHasResumableContent(state: AdhdSavedState): boolean {
  if (typeof state.rawNotes === "string" && state.rawNotes.trim()) return true;
  if (typeof state.formulation === "string" && state.formulation.trim()) return true;
  if (typeof state.recommendationShorthand === "string" && state.recommendationShorthand.trim()) {
    return true;
  }
  if (typeof state.severityStated === "string" && state.severityStated.trim()) return true;
  if (typeof state.clinicianStatedFraming === "string" && state.clinicianStatedFraming.trim()) {
    return true;
  }
  if (typeof state.mentalHealthFraming === "string" && state.mentalHealthFraming.trim()) return true;
  if (state.divaState && state.divaState !== "not-administered") return true;
  if (state.asdActive || state.mentalHealthGreenLight || state.medicationWanted) return true;
  if (typeof state.assessmentDate === "string" && state.assessmentDate.trim()) return true;
  if (state.assessmentModality) return true;
  if (Array.isArray(state.attendingParents) && state.attendingParents.length > 0) return true;
  if (
    state.criteriaStates &&
    Object.values(state.criteriaStates).some((value) => value && value !== "unset")
  ) {
    return true;
  }
  const sections = state.sectionTexts ?? state.sectionText;
  if (sections && Object.values(sections).some((text) => typeof text === "string" && text.trim())) {
    return true;
  }
  if (Array.isArray(state.collateralDocs) && state.collateralDocs.length > 0) return true;
  if (state.cliniko?.patientId) return true;
  const d = state.patientDetails;
  if (
    d &&
    (d.clientName?.trim() ||
      d.parent1?.trim() ||
      d.dob?.trim() ||
      d.school?.trim() ||
      d.yearLevel?.trim())
  ) {
    return true;
  }
  return false;
}

/** Clinical working content only — ignores Cliniko link and demographics. */
function adhdHasClinicalWorkingContent(args: {
  rawNotes: string;
  collateralDocs: CollateralDoc[];
  divaState: DivaState;
  criteriaStates: Record<string, AdhdCriterionState>;
  severityStated: string;
  asdActive: boolean;
  clinicianStatedFraming: string;
  mentalHealthFraming: string;
  mentalHealthGreenLight: boolean;
  recommendationShorthand: string;
  medicationWanted: boolean;
  assessmentDate: string;
  assessmentModality: AssessmentModality;
  attendingParents: AttendingParent[];
  formulation: string;
  sectionTexts: Record<SectionId, string>;
}): boolean {
  if (args.rawNotes.trim()) return true;
  if (args.collateralDocs.length > 0) return true;
  if (args.divaState !== "not-administered") return true;
  if (Object.values(args.criteriaStates).some((state) => state && state !== "unset")) return true;
  if (args.severityStated.trim()) return true;
  if (args.asdActive) return true;
  if (args.clinicianStatedFraming.trim()) return true;
  if (args.mentalHealthFraming.trim()) return true;
  if (args.mentalHealthGreenLight) return true;
  if (args.recommendationShorthand.trim()) return true;
  if (args.medicationWanted) return true;
  if (args.assessmentDate.trim()) return true;
  if (args.assessmentModality) return true;
  if (args.attendingParents.length > 0) return true;
  if (args.formulation.trim()) return true;
  if (Object.values(args.sectionTexts).some((text) => text.trim())) return true;
  return false;
}

function emptySectionTexts(): Record<SectionId, string> {
  return {
    "presenting-concerns": "",
    "background-pregnancy-birth": "",
    "background-early-development": "",
    "background-educational-history": "",
    "background-emotional-behavioural-sensory": "",
    "collateral-summary": "",
    recommendations: "",
  };
}

/** Find an existing Cliniko patient with this name and date of birth, or create one. */
async function createClinikoPatientFile(
  details: PatientDetails,
  source: "cliniko" | "halaxy" = "cliniko"
): Promise<
  | { ok: true; patientId: string; connectedName: string; baseline: ClinikoBaseline }
  | { ok: false; message: string }
> {
  if (!details.clientName.trim()) {
    return {
      ok: false,
      message: "Add the child's name, then save.",
    };
  }
  try {
    const res = await fetch(`${practiceApiBase(source)}/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientName: details.clientName,
        dateOfBirth: details.dob,
        email: details.parentEmail,
        phone: details.phone,
        parent1: details.parent1,
        parent2: details.parent2,
        parent1Relationship: details.parent1Relationship,
        parent2Relationship: details.parent2Relationship,
        school: details.school,
        yearLevel: details.yearLevel,
        assessmentType: details.assessmentType || "ADHD",
        referringPractitioner: details.referringPractitioner,
        referringPractitionerType: details.referringPractitionerType,
        referringPractitionerEmail: details.referringPractitionerEmail,
      }),
    });
    const data = (await res.json()) as {
      error?: string;
      patient?: { id: string; first_name?: string; last_name?: string; date_of_birth?: string | null };
    };
    if (!res.ok || !data.patient?.id) {
      return { ok: false, message: data.error || `Could not create the ${practiceLabel(source)} patient file.` };
    }
    const connectedName =
      [data.patient.first_name, data.patient.last_name].filter(Boolean).join(" ").trim() ||
      details.clientName.trim();
    return {
      ok: true,
      patientId: data.patient.id,
      connectedName,
      baseline: {
        standard: {
          clientName: connectedName,
          dob: data.patient.date_of_birth || details.dob.trim(),
          phone: details.phone.trim(),
          address: details.address.trim(),
        },
        custom: {
          schoolName: details.school.trim(),
          yearLevel: details.yearLevel.trim(),
          assessmentType: (details.assessmentType || "ADHD").trim(),
          referrerName: details.referringPractitioner.trim(),
          referrerType: details.referringPractitionerType.trim(),
          referrerEmail: details.referringPractitionerEmail.trim(),
          parent1Relationship: details.parent1Relationship.trim(),
          parent2Relationship: details.parent2Relationship.trim(),
        },
      },
    };
  } catch {
    return { ok: false, message: `Could not reach ${practiceLabel(source)} to create the patient file.` };
  }
}

async function attachAdhdDraftToCliniko(
  patientId: string,
  state: object,
  source: "cliniko" | "halaxy" = "cliniko"
): Promise<boolean> {
  try {
    const res = await fetch(`${practiceApiBase(source)}/files`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId,
        filename: "texlex-state-adhd.json",
        content: JSON.stringify(state),
        contentType: "application/json",
        encoding: "utf8",
        description: "Texlex ADHD report draft",
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export default function AdhdReportPage() {
  const [patientDetails, setPatientDetails] = useState<PatientDetails>(emptyPatientDetails);
  const [cliniko, setCliniko] = useState<ClinikoDraftState | null>(null);
  const [rawNotes, setRawNotes] = useState("");
  const [collateralDocs, setCollateralDocs] = useState<CollateralDoc[]>([]);
  const [clinikoNotice, setClinikoNotice] = useState<string | null>(null);
  const [clinikoIntakeResetKey, setClinikoIntakeResetKey] = useState(0);

  const [sectionTexts, setSectionTexts] = useState<Record<SectionId, string>>(emptySectionTexts);
  const sectionTextsRef = useRef(sectionTexts);
  useEffect(() => {
    sectionTextsRef.current = sectionTexts;
  }, [sectionTexts]);
  const [sectionGenerating, setSectionGenerating] =
    useState<Record<SectionId, boolean>>(emptySectionGenerating);
  /** Bumped on reset / patient switch so in-flight writers cannot land on a cleared report. */
  const genSessionRef = useRef(0);
  /** One in-flight request per section. Starting formulation must not cancel recommendations. */
  const targetAbortRef = useRef<Record<string, AbortController>>({});
  const targetTokenRef = useRef<Record<string, number>>({});
  const targetTokenSeqRef = useRef(0);
  /** Bumped on reset and at Generate-all start; stops the bulk loop from continuing after a wipe. */
  const bulkRunRef = useRef(0);
  const lastHydratedPatientIdRef = useRef<string | null>(null);
  /** >0 while calendar/search load (+ file import) is in flight — blocks draft restore races. */
  const clinikoPatientLoadLockRef = useRef(0);
  const [clinikoPatientLoadGate, setClinikoPatientLoadGate] = useState(0);

  const applyIfCurrent = useCallback((session: number, fn: () => void): boolean => {
    if (genSessionRef.current !== session) return false;
    fn();
    return true;
  }, []);

  const beginTargetRequest = useCallback((key: string): { session: number; token: number; signal: AbortSignal } => {
    targetAbortRef.current[key]?.abort();
    const controller = new AbortController();
    targetAbortRef.current[key] = controller;
    const token = ++targetTokenSeqRef.current;
    targetTokenRef.current[key] = token;
    return { session: genSessionRef.current, token, signal: controller.signal };
  }, []);

  const applyIfTarget = useCallback(
    (session: number, key: string, token: number, fn: () => void): boolean => {
      if (genSessionRef.current !== session) return false;
      if (targetTokenRef.current[key] !== token) return false;
      fn();
      return true;
    },
    []
  );

  const abortAllGeneration = useCallback(() => {
    genSessionRef.current += 1;
    for (const controller of Object.values(targetAbortRef.current)) controller.abort();
    targetAbortRef.current = {};
  }, []);

  const [divaState, setDivaState] = useState<DivaState>("not-administered");
  const [criteriaStates, setCriteriaStates] = useState<Record<string, AdhdCriterionState>>({});
  const [severityStated, setSeverityStated] = useState("");
  const [asdActive, setAsdActive] = useState(false);
  const [clinicianStatedFraming, setClinicianStatedFraming] = useState("");
  const [mentalHealthFraming, setMentalHealthFraming] = useState("");
  const [mentalHealthGreenLight, setMentalHealthGreenLight] = useState(false);
  const [recommendationShorthand, setRecommendationShorthand] = useState("");
  const [medicationWanted, setMedicationWanted] = useState(false);
  const [assessmentDate, setAssessmentDate] = useState("");
  const [assessmentModality, setAssessmentModality] = useState<AssessmentModality>("");
  const [attendingParents, setAttendingParents] = useState<AttendingParent[]>([]);

  const [formulation, setFormulation] = useState("");
  const [formulationGenerating, setFormulationGenerating] = useState(false);

  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkLabel, setBulkLabel] = useState("");
  const [pdfBusyMode, setPdfBusyMode] = useState<"only" | "save" | "preview" | null>(null);
  const pdfDownloading = pdfBusyMode !== null;
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewError, setPdfPreviewError] = useState<string | null>(null);
  const [finalPackageReady, setFinalPackageReady] = useState(false);
  const [referralContact, setReferralContact] = useState<ReferralDoctor | null>(null);
  const [correspondence, setCorrespondence] = useState<CorrespondenceRecord | null>(null);
  const [sendDrawerOpen, setSendDrawerOpen] = useState(false);
  const [todayOpen, setTodayOpen] = useState(true);
  const [finalizeReviewRuns, setFinalizeReviewRuns] = useState<ReviewRun[]>([]);
  const [finalizeReviewing, setFinalizeReviewing] = useState(false);
  const [finalizeReviewError, setFinalizeReviewError] = useState<string | null>(null);

  const [saveFailed, setSaveFailed] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [lastEditAt, setLastEditAt] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  /** Last successful Supabase confirmed-save — used for beforeunload dirty check. */
  const [lastCloudSavedAt, setLastCloudSavedAt] = useState<string | null>(null);
  const [localDraftRestoredNotice, setLocalDraftRestoredNotice] = useState<{
    lastSaved: string;
    storageKey: string;
  } | null>(null);
  const [newReportModalOpen, setNewReportModalOpen] = useState(false);
  const [skipNewReportConfirmSession, setSkipNewReportConfirmSession] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [reportEpoch, setReportEpoch] = useState(0);
  const [draftResumePrompt, setDraftResumePrompt] = useState<{
    patientLabel: string;
    lastSavedLabel: string;
    stored: AdhdSavedState;
    patientId: string;
  } | null>(null);
  const localDraftHydratedRef = useRef(false);
  const suppressAutosaveRef = useRef(false);
  const localDraftKeyRef = useRef(engineLocalDraftKey("adhd", null));

  const touch = useCallback(() => {
    setLastEditAt(Date.now());
    setSaveStatus("idle");
  }, []);

  const draftIsEffectivelyEmpty = useMemo(
    () =>
      isAdhdDraftEffectivelyEmpty({
        patientDetails,
        cliniko,
        rawNotes,
        collateralDocs,
        divaState,
        criteriaStates,
        severityStated,
        asdActive,
        clinicianStatedFraming,
        mentalHealthFraming,
        mentalHealthGreenLight,
        recommendationShorthand,
        medicationWanted,
        assessmentDate,
        assessmentModality,
        attendingParents,
        formulation,
        sectionTexts,
      }),
    [
      patientDetails,
      cliniko,
      rawNotes,
      collateralDocs,
      divaState,
      criteriaStates,
      severityStated,
      asdActive,
      clinicianStatedFraming,
      mentalHealthFraming,
      mentalHealthGreenLight,
      recommendationShorthand,
      medicationWanted,
      assessmentDate,
      assessmentModality,
      attendingParents,
      formulation,
      sectionTexts,
    ]
  );

  const reportedClient = useMemo(
    () => fillEmptyClientFields(patientDetails, extractClientDemographicsFromNotes(rawNotes)),
    [patientDetails, rawNotes]
  );
  const reportedDetails = reportedClient.next;

  const input = useMemo<AdhdClinicianInput>(
    () => ({
      childName: reportedDetails.clientName || "the child",
      ageYears: ageYearsFromDob(reportedDetails.dob),
      chronologicalAgeLabel: chronologicalAgeLabel(reportedDetails.dob),
      yearLevel: reportedDetails.yearLevel,
      school: reportedDetails.school,
      parent1: reportedDetails.parent1,
      parent2: reportedDetails.parent2,
      parent1Relationship: reportedDetails.parent1Relationship,
      parent2Relationship: reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality: modalityLabel(assessmentModality),
      divaState,
      criteriaStates,
      severityStated: severityStated.trim() || null,
      asdActive,
      clinicianStatedFraming,
      mentalHealthFraming: mentalHealthFraming.trim() || null,
      recommendationShorthand: parseRecommendationShorthand(recommendationShorthand),
      medicationWanted,
      mentalHealthGreenLight,
    }),
    [
      reportedDetails.clientName,
      reportedDetails.dob,
      reportedDetails.yearLevel,
      reportedDetails.school,
      reportedDetails.parent1,
      reportedDetails.parent2,
      reportedDetails.parent1Relationship,
      reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality,
      divaState,
      criteriaStates,
      severityStated,
      asdActive,
      clinicianStatedFraming,
      mentalHealthFraming,
      recommendationShorthand,
      medicationWanted,
      mentalHealthGreenLight,
    ]
  );

  const pipeline = useAdhdEnginePipeline(rawNotes, input);

  const inattention = useMemo(
    () => ADHD_CRITERIA.filter((c) => /^IA/i.test(c.code)),
    []
  );
  const hyperactivity = useMemo(
    () => ADHD_CRITERIA.filter((c) => /^HI/i.test(c.code)),
    []
  );

  const setCriterion = useCallback((code: string, state: AdhdCriterionState) => {
    touch();
    setCriteriaStates((prev) => ({ ...prev, [code]: state }));
  }, [touch]);

  const collateralPayload = useMemo(
    () => ({
      collateralContent: buildCollateralManifestForApi(collateralDocs),
      ...buildCollateralPdfPayload(collateralDocs),
    }),
    [collateralDocs]
  );

  const generationBody = useMemo(
    () => ({
      clientName: reportedDetails.clientName,
      pronouns: reportedDetails.pronouns,
      chronologicalAge: chronologicalAgeLabel(reportedDetails.dob),
      yearLevel: reportedDetails.yearLevel,
      school: reportedDetails.school,
      parent1: reportedDetails.parent1,
      parent2: reportedDetails.parent2,
      parent1Relationship: reportedDetails.parent1Relationship,
      parent2Relationship: reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality: modalityLabel(assessmentModality),
      dob: reportedDetails.dob,
      rawNotes,
      pathway: "adhd" as const,
      collateralContent: [
        collateralPayload.collateralContent,
        formatOmittedCollateralNotice(collateralPayload.omittedCollateralDocuments),
      ]
        .filter(Boolean)
        .join("\n\n"),
    }),
    [
      reportedDetails.clientName,
      reportedDetails.pronouns,
      reportedDetails.dob,
      reportedDetails.yearLevel,
      reportedDetails.school,
      reportedDetails.parent1,
      reportedDetails.parent2,
      reportedDetails.parent1Relationship,
      reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality,
      rawNotes,
      collateralPayload,
    ]
  );

  const clinicianLock = useMemo(
    () => ({
      childName: reportedDetails.clientName,
      chronologicalAge: chronologicalAgeLabel(reportedDetails.dob),
      ageYears: ageYearsFromDob(reportedDetails.dob),
      yearLevel: reportedDetails.yearLevel,
      school: reportedDetails.school,
      parent1: reportedDetails.parent1,
      parent2: reportedDetails.parent2,
      parent1Relationship: reportedDetails.parent1Relationship,
      parent2Relationship: reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality: modalityLabel(assessmentModality),
      divaState,
      presentation:
        divaState === "negative"
          ? "ADHD not met"
          : divaState === "not-administered"
            ? null
            : pipeline.presentation.presentation,
      severityStated: severityStated.trim() || null,
      criteriaStates,
      inattentionMet: pipeline.counts.inattentionMet,
      inattentionTotal: pipeline.counts.inattentionTotal,
      hyperactivityMet: pipeline.counts.hyperactivityMet,
      hyperactivityTotal: pipeline.counts.hyperactivityTotal,
      threshold: pipeline.presentation.threshold,
    }),
    [
      reportedDetails.clientName,
      reportedDetails.dob,
      reportedDetails.yearLevel,
      reportedDetails.school,
      reportedDetails.parent1,
      reportedDetails.parent2,
      reportedDetails.parent1Relationship,
      reportedDetails.parent2Relationship,
      attendingParents,
      assessmentDate,
      assessmentModality,
      divaState,
      severityStated,
      criteriaStates,
      pipeline.presentation.presentation,
      pipeline.presentation.threshold,
      pipeline.counts.inattentionMet,
      pipeline.counts.inattentionTotal,
      pipeline.counts.hyperactivityMet,
      pipeline.counts.hyperactivityTotal,
    ]
  );

  const collateralDocsRef = useRef(collateralDocs);
  const collateralLoadRef = useRef<Promise<CollateralDoc[]> | null>(null);
  useEffect(() => {
    collateralDocsRef.current = collateralDocs;
  }, [collateralDocs]);

  const ensureCollateralDocsForGenerate = useCallback(async (): Promise<CollateralDoc[]> => {
    if (collateralLoadRef.current) return collateralLoadRef.current;
    const run = (async () => {
      const docs = collateralDocsRef.current;
      const patientId = cliniko?.patientId?.trim();
      if (!patientId || !docs.some(collateralDocNeedsPdfBytes)) return docs;
      setClinikoNotice("Loading collateral files before generation.");
      try {
        const result = await importClinikoAttachmentsIntoCollateral({
          patientId,
          existingDocs: docs,
          asrsOnly: false,
        });
        if (!result.additions.length) return collateralDocsRef.current;
        const merged = mergeImportedCollateralDocs(collateralDocsRef.current, result.additions);
        collateralDocsRef.current = merged;
        setCollateralDocs(merged);
        return merged;
      } catch (err) {
        console.warn("[Texlex] Could not load Cliniko collateral PDFs before generate:", err);
        return collateralDocsRef.current;
      }
    })().finally(() => {
      collateralLoadRef.current = null;
    });
    collateralLoadRef.current = run;
    return run;
  }, [cliniko?.patientId]);

  const publishReportedClientDetails = useCallback(
    (notes: string = rawNotes) => {
      const result =
        notes === rawNotes
          ? reportedClient
          : fillEmptyClientFields(patientDetails, extractClientDemographicsFromNotes(notes));
      if (!result.filled.length) return "";
      touch();
      setPatientDetails(result.next);
      return `Filled from the raw notes: ${result.filled.join(", ")}.`;
    },
    [patientDetails, rawNotes, reportedClient, touch]
  );

  const generateSection = useCallback(
    async (sectionId: SectionId, route: string): Promise<string | null> => {
      const detailsNote = publishReportedClientDetails();
      let collateralRequest: ReturnType<typeof buildCollateralPdfPayload> | null = null;
      let collateralDocsForRequest = collateralDocsRef.current;
      scrollReportSectionIntoView(sectionId);
      if (sectionId === "collateral-summary") {
        setSectionGenerating((prev) => ({ ...prev, [sectionId]: true }));
        collateralDocsForRequest = await ensureCollateralDocsForGenerate();
        collateralRequest = buildCollateralPdfPayload(collateralDocsForRequest);
        if (
          collateralRequest.pendingCollateralDocuments.length > 0 &&
          collateralRequest.collateralPdfDocuments.length === 0
        ) {
          const names = collateralRequest.pendingCollateralDocuments
            .map((doc) => doc.filename)
            .join(", ");
          const message = `Collateral files are listed but not loaded (${names}). Generation did not start.`;
          setSectionGenerating((prev) => ({ ...prev, [sectionId]: false }));
          setClinikoNotice(message);
          return message;
        }
      }
      const { session, token, signal } = beginTargetRequest(sectionId);
      const live = (fn: () => void) => applyIfTarget(session, sectionId, token, fn);
      const body =
        sectionId === "collateral-summary" && collateralRequest
          ? {
              ...generationBody,
              collateralContent: [
                buildCollateralManifestForApi(collateralDocsForRequest),
                formatOmittedCollateralNotice(collateralRequest.omittedCollateralDocuments),
              ]
                .filter(Boolean)
                .join("\n\n"),
              collateralPdfDocuments: collateralRequest.collateralPdfDocuments,
              unsupportedCollateralDocuments: collateralRequest.unsupportedCollateralDocuments,
              pendingCollateralDocuments: collateralRequest.pendingCollateralDocuments,
            }
          : generationBody;

      live(() => {
        setSectionGenerating((prev) => ({ ...prev, [sectionId]: true }));
        if (sectionId === "collateral-summary" && collateralRequest) {
          const note = formatOmittedCollateralNotice(collateralRequest.omittedCollateralDocuments);
          const combined = [detailsNote, note].filter(Boolean).join(" ");
          if (combined) setClinikoNotice(combined);
        } else if (detailsNote) {
          setClinikoNotice(detailsNote);
        }
      });

      let started = false;
      let written = "";
      let landed = false;
      try {
        await streamSse(
          route,
          body,
          (delta) => {
            const next = started ? written + delta : delta;
            const wrote = live(() => {
              setSectionTexts((prev) => ({
                ...prev,
                [sectionId]: started ? prev[sectionId] + delta : delta,
              }));
            });
            if (wrote) {
              written = next;
              started = true;
              landed = true;
            }
          },
          signal,
          (finalText) => {
            const wrote = live(() => {
              setSectionTexts((prev) => ({ ...prev, [sectionId]: finalText }));
            });
            if (wrote) {
              written = finalText;
              started = true;
              landed = true;
            }
          }
        );
        if (landed && written.trim()) {
          sectionTextsRef.current = { ...sectionTextsRef.current, [sectionId]: written };
        }
        return null;
      } catch (err) {
        if (signal.aborted) return null;
        const message = err instanceof Error ? err.message : "Generation failed";
        live(() => setClinikoNotice(message));
        return message;
      } finally {
        live(() => {
          setSectionGenerating((prev) => ({ ...prev, [sectionId]: false }));
        });
      }
    },
    [
      applyIfTarget,
      beginTargetRequest,
      ensureCollateralDocsForGenerate,
      generationBody,
      publishReportedClientDetails,
    ]
  );

  const [sessionSectionsGenerating, setSessionSectionsGenerating] = useState(false);

  const runSessionNarrativeFromTranscript = useCallback(
    async (transcript: string) => {
      const sessionNotes = transcript.trim();
      if (sessionNotes.length < 20) {
        throw new Error("Transcript needs at least 20 characters before generating sections.");
      }

      const existing = rawNotes.trim();
      const mergedNotes =
        !existing
          ? sessionNotes
          : existing.includes(sessionNotes)
            ? existing
            : `${existing}\n\n--- Whisper transcript ---\n\n${sessionNotes}`;

      touch();
      setRawNotes(mergedNotes);

      const fromTranscript = fillEmptyClientFields(
        patientDetails,
        extractClientDemographicsFromNotes(mergedNotes)
      );
      if (fromTranscript.filled.length) {
        touch();
        setPatientDetails(fromTranscript.next);
      }
      const filledDetails = fromTranscript.next;
      const body = {
        ...generationBody,
        rawNotes: mergedNotes,
        clientName: filledDetails.clientName,
        pronouns: filledDetails.pronouns,
        chronologicalAge: chronologicalAgeLabel(filledDetails.dob),
        yearLevel: filledDetails.yearLevel,
        school: filledDetails.school,
        parent1: filledDetails.parent1,
        parent2: filledDetails.parent2,
        parent1Relationship: filledDetails.parent1Relationship,
        parent2Relationship: filledDetails.parent2Relationship,
        dob: filledDetails.dob,
      };

      const batch = beginTargetRequest("session-narrative");
      setSessionSectionsGenerating(true);
      try {
        for (const section of SESSION_NARRATIVE_SECTIONS) {
          if (batch.signal.aborted || genSessionRef.current !== batch.session) return;
          const { session, token, signal } = beginTargetRequest(section.id);
          const live = (fn: () => void) => applyIfTarget(session, section.id, token, fn);
          live(() => {
            setSectionGenerating((prev) => ({ ...prev, [section.id]: true }));
            setSectionTexts((prev) => ({ ...prev, [section.id]: "" }));
          });
          try {
            await streamSse(
              section.route,
              body,
              (delta) => {
                live(() => {
                  setSectionTexts((prev) => ({
                    ...prev,
                    [section.id]: prev[section.id] + delta,
                  }));
                });
              },
              signal
            );
          } finally {
            live(() => {
              setSectionGenerating((prev) => ({ ...prev, [section.id]: false }));
            });
          }
        }
      } finally {
        applyIfTarget(batch.session, "session-narrative", batch.token, () =>
          setSessionSectionsGenerating(false)
        );
      }
    },
    [applyIfTarget, beginTargetRequest, generationBody, patientDetails, rawNotes, touch]
  );

  const generateFormulation = useCallback(async (): Promise<string | null> => {
    const collateralSummary = sectionTextsRef.current["collateral-summary"] ?? "";
    scrollReportSectionIntoView("formulation");
    const detailsNote = publishReportedClientDetails();
    const docs = await ensureCollateralDocsForGenerate();
    const formulationCollateral = buildCollateralPdfPayload(docs);
    const { session, token, signal } = beginTargetRequest("formulation");
    const live = (fn: () => void) => applyIfTarget(session, "formulation", token, fn);
    live(() => {
      setFormulationGenerating(true);
      const note = formatOmittedCollateralNotice(formulationCollateral.omittedCollateralDocuments);
      const pending =
        formulationCollateral.pendingCollateralDocuments.length > 0 &&
        formulationCollateral.collateralPdfDocuments.length === 0
          ? `Collateral files are listed but not loaded (${formulationCollateral.pendingCollateralDocuments
              .map((doc) => doc.filename)
              .join(", ")}).`
          : "";
      const combined = [detailsNote, pending, note].filter(Boolean).join(" ");
      if (combined) setClinikoNotice(combined);
    });
    try {
      const res = await fetch("/api/generate/adhd-formulation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: pipeline.formulationPrompt,
          clientName: reportedDetails.clientName,
          rawNotes,
          clinicianLock,
          collateralSummary,
          ...formulationCollateral,
        }),
        signal,
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || "Formulation generation failed");
      }
      if (data.text) {
        live(() => setFormulation(data.text!));
      }
      return null;
    } catch (err) {
      if (signal.aborted) return null;
      if (err instanceof DOMException && err.name === "AbortError") return null;
      if (err instanceof Error && err.name === "AbortError") return null;
      const message = err instanceof Error ? err.message : "Formulation generation failed";
      live(() => setClinikoNotice(message));
      return message;
    } finally {
      live(() => setFormulationGenerating(false));
    }
  }, [
    applyIfTarget,
    beginTargetRequest,
    clinicianLock,
    ensureCollateralDocsForGenerate,
    pipeline.formulationPrompt,
    publishReportedClientDetails,
    reportedDetails.clientName,
    rawNotes,
  ]);

  const generateRecommendationsFromShorthand = useCallback(() => {
    const items = pipeline.recommendations;
    if (!items.length) {
      setClinikoNotice(
        "Enter recommendation shorthand first (comma or line separated). Output will contain exactly those items only."
      );
      return;
    }
    const session = genSessionRef.current;
    applyIfCurrent(session, () => {
      touch();
      setSectionTexts((prev) => ({
        ...prev,
        recommendations: formatExpandedRecommendations(items),
      }));
      setClinikoNotice(
        `Expanded exactly ${items.length} recommendation item(s) from your shorthand. Nothing else was added.`
      );
    });
  }, [applyIfCurrent, pipeline.recommendations, touch]);

  const generateRecommendationsFromNotes = useCallback(async (): Promise<string | null> => {
    scrollReportSectionIntoView("recommendations");
    const detailsNote = publishReportedClientDetails();
    if (rawNotes.trim().length < 20) {
      const message = "Raw clinical notes need at least 20 characters before generating recommendations.";
      setClinikoNotice(message);
      return message;
    }
    const { session, token, signal } = beginTargetRequest("recommendations");
    const live = (fn: () => void) => applyIfTarget(session, "recommendations", token, fn);
    live(() => {
      setSectionGenerating((prev) => ({ ...prev, recommendations: true }));
      touch();
    });
    let started = false;
    try {
      const engineContext = buildAdhdEngineContextBlock({
        presentation: pipeline.presentation.presentation,
        inattentionMet: pipeline.counts.inattentionMet,
        inattentionTotal: pipeline.counts.inattentionTotal,
        hyperactivityMet: pipeline.counts.hyperactivityMet,
        hyperactivityTotal: pipeline.counts.hyperactivityTotal,
        threshold: pipeline.presentation.threshold,
        severityStated,
        criteriaStates,
        divaState,
      });
      const diagnosticConclusion =
        pipeline.presentation.presentation?.trim() ||
        (divaState === "negative" ? "ADHD not met on current engine settings" : "");

      await streamAdhdRecommendationsSse(
        "/api/generate/adhd-recommendations",
        {
          clientName: reportedDetails.clientName,
          pronouns: reportedDetails.pronouns,
          chronologicalAge: chronologicalAgeLabel(reportedDetails.dob),
          yearLevel: reportedDetails.yearLevel,
          school: reportedDetails.school,
          referringPractitioner: patientDetails.referringPractitioner,
          referringPractitionerType: patientDetails.referringPractitionerType,
          rawNotes,
          formulation,
          engineContext,
          ageYears: ageYearsFromDob(reportedDetails.dob),
          diagnosticConclusion,
          patientDetails: {
            clientName: reportedDetails.clientName,
            pronouns: reportedDetails.pronouns,
            chronologicalAge: chronologicalAgeLabel(reportedDetails.dob),
            yearLevel: reportedDetails.yearLevel,
            school: reportedDetails.school,
            referringPractitioner: patientDetails.referringPractitioner,
            referringPractitionerType: patientDetails.referringPractitionerType,
          },
          ratingsAssigned: {
            inattentionMet: pipeline.counts.inattentionMet,
            hyperactivityMet: pipeline.counts.hyperactivityMet,
            threshold: pipeline.presentation.threshold,
          },
        },
        (delta) => {
          const wrote = live(() => {
            setSectionTexts((prev) => ({
              ...prev,
              recommendations: started ? (prev.recommendations ?? "") + delta : delta,
            }));
          });
          if (wrote) started = true;
        },
        (finalContent) => {
          if (!finalContent) return;
          live(() => {
            setSectionTexts((prev) => ({
              ...prev,
              recommendations: finalContent,
            }));
          });
        },
        signal
      );
      live(() => {
        setClinikoNotice(
          [
            detailsNote,
            "Recommendations drafted in Texlex clinical voice from the raw notes. Review before finalising.",
          ]
            .filter(Boolean)
            .join(" ")
        );
      });
      return null;
    } catch (err) {
      if (signal.aborted) return null;
      if (err instanceof DOMException && err.name === "AbortError") return null;
      if (err instanceof Error && err.name === "AbortError") return null;
      const message = err instanceof Error ? err.message : "Recommendations generation failed";
      live(() => setClinikoNotice(message));
      return message;
    } finally {
      live(() => {
        setSectionGenerating((prev) => ({ ...prev, recommendations: false }));
      });
    }
  }, [
    applyIfTarget,
    beginTargetRequest,
    criteriaStates,
    divaState,
    formulation,
    patientDetails.referringPractitioner,
    patientDetails.referringPractitionerType,
    publishReportedClientDetails,
    reportedDetails.clientName,
    reportedDetails.dob,
    reportedDetails.pronouns,
    reportedDetails.school,
    reportedDetails.yearLevel,
    pipeline.counts.hyperactivityMet,
    pipeline.counts.hyperactivityTotal,
    pipeline.counts.inattentionMet,
    pipeline.counts.inattentionTotal,
    pipeline.presentation.presentation,
    pipeline.presentation.threshold,
    rawNotes,
    severityStated,
    touch,
  ]);

  const generateAllSections = useCallback(async () => {
    const hasReadyPdf = collateralPayload.collateralPdfDocuments.length > 0;
    if (rawNotes.trim().length < 20 && !hasReadyPdf) {
      setClinikoNotice(
        "Raw clinical notes need at least 20 characters, or upload a ready PDF, before generating."
      );
      return;
    }
    const runId = ++bulkRunRef.current;
    const totalSteps = NARRATIVE_SECTIONS.length + 2;
    const sizeNote = formatOmittedCollateralNotice(collateralPayload.omittedCollateralDocuments);
    const problems: string[] = [];
    setBulkRunning(true);
    setBulkLabel(`Generating 1 of ${totalSteps} - ${NARRATIVE_SECTIONS[0]!.label}`);
    if (sizeNote) setClinikoNotice(sizeNote);
    try {
      for (let i = 0; i < NARRATIVE_SECTIONS.length; i++) {
        if (bulkRunRef.current !== runId) return;
        const section = NARRATIVE_SECTIONS[i]!;
        setBulkLabel(`Generating ${i + 1} of ${totalSteps} - ${section.label}`);
        const sectionError = await generateSection(section.id, section.route);
        if (sectionError) problems.push(`${section.label}: ${sectionError}`);
      }
      if (bulkRunRef.current !== runId) return;
      setBulkLabel(`Generating ${NARRATIVE_SECTIONS.length + 1} of ${totalSteps} - Formulation`);
      const formulationError = await generateFormulation();
      if (formulationError) problems.push(`Formulation: ${formulationError}`);
      if (bulkRunRef.current !== runId) return;
      setBulkLabel(`Generating ${totalSteps} of ${totalSteps} - Recommendations`);
      const recommendationsError = await generateRecommendationsFromNotes();
      if (recommendationsError) problems.push(`Recommendations: ${recommendationsError}`);
      if (bulkRunRef.current !== runId) return;
      if (problems.length) {
        setClinikoNotice([sizeNote, ...problems].filter(Boolean).join(" "));
      }
    } catch (err) {
      if (bulkRunRef.current !== runId) return;
      setClinikoNotice(err instanceof Error ? err.message : "Generate all failed");
    } finally {
      if (bulkRunRef.current === runId) {
        setBulkRunning(false);
        setBulkLabel("");
      }
    }
  }, [
    collateralPayload.collateralPdfDocuments.length,
    collateralPayload.omittedCollateralDocuments,
    generateFormulation,
    generateRecommendationsFromNotes,
    generateSection,
    rawNotes,
  ]);

  const buildSaveState = useCallback(
    () => ({
      engine: "adhd" as const,
      patientDetails,
      cliniko,
      rawNotes,
      collateralDocs: serialiseCollateralDocsForStorage(collateralDocs),
      sectionTexts,
      sectionText: sectionTexts,
      divaState,
      criteriaStates,
      severityStated,
      asdActive,
      clinicianStatedFraming,
      mentalHealthFraming,
      mentalHealthGreenLight,
      recommendationShorthand,
      medicationWanted,
      assessmentDate,
      assessmentModality,
      attendingParents,
      formulation,
      lastSaved: new Date().toISOString(),
      finalPackageReady,
      finalizeReviewRuns: finalizeReviewRuns.slice(-20),
      referralContact,
      correspondence,
    }),
    [
      patientDetails,
      cliniko,
      rawNotes,
      collateralDocs,
      sectionTexts,
      divaState,
      criteriaStates,
      severityStated,
      asdActive,
      clinicianStatedFraming,
      mentalHealthFraming,
      mentalHealthGreenLight,
      recommendationShorthand,
      medicationWanted,
      assessmentDate,
      assessmentModality,
      attendingParents,
      formulation,
      finalPackageReady,
      finalizeReviewRuns,
      referralContact,
      correspondence,
    ]
  );

  const persistLocalDraftNow = useCallback(
    (
      state: ReturnType<typeof buildSaveState> = buildSaveState(),
      session?: number
    ) => {
      // Stale-epoch only: omit session for normal autosave / clinician Save after reset.
      if (session !== undefined && session !== genSessionRef.current) return false;
      const key = engineLocalDraftKey("adhd", state.cliniko?.patientId ?? cliniko?.patientId);
      // Never write a linked patient's state into the unassigned key, or vice versa.
      if (!draftMatchesStorageKey("adhd", key, state)) return false;
      if (!adhdSavedStateHasResumableContent(state)) {
        return true;
      }
      const result = writeLocalEngineDraft("adhd", key, state);
      if (result.ok) {
        localDraftKeyRef.current = key;
        setLastSavedAt(result.lastSaved);
        setSaveStatus("saved");
        setSaveFailed(false);
        // When work is keyed to a patient, drop the unassigned safety net so remount
        // cannot restore a stale pre-link draft.
        if (state.cliniko?.patientId) {
          clearLocalEngineDraft(engineLocalDraftKey("adhd", null));
        }
      } else {
        setSaveFailed(true);
      }
      return result.ok;
    },
    [buildSaveState, cliniko?.patientId]
  );

  const saveReport = useCallback(
    async (session?: number): Promise<boolean> => {
      // Stale-epoch only: omit session for normal Save / pre-switch persist.
      if (session !== undefined && session !== genSessionRef.current) return false;
      let patientId = cliniko?.patientId;
      let state = buildSaveState();
      const localOk = persistLocalDraftNow(state, session);
      if (!patientId) {
        const linked = await createClinikoPatientFile(patientDetails, readStoredPracticeSource());
        if (!linked.ok) {
          setSaveFailed(false);
          setSaveStatus(localOk ? "saved" : "idle");
          setClinikoNotice(
            localOk
              ? `${linked.message} A copy is saved on this browser.`
              : linked.message
          );
          return false;
        }
        patientId = linked.patientId;
        const draftCliniko: ClinikoDraftState = {
          patientId,
          connectedName: linked.connectedName,
          syncEnabled: readStoredPracticeSource() !== "halaxy",
          source: readStoredPracticeSource(),
          baseline: linked.baseline,
        };
        setCliniko(draftCliniko);
        lastHydratedPatientIdRef.current = patientId;
        state = { ...state, cliniko: draftCliniko };
        persistLocalDraftNow(state, session);
      }
      setSaveStatus("saving");
      try {
        const ok = await saveReportStateForEngine("adhd", patientId, state);
        const recordSource = cliniko?.source ?? readStoredPracticeSource();
        const recordName = practiceLabel(recordSource);
        const attached =
          ok && recordSource !== "halaxy"
            ? await attachAdhdDraftToCliniko(patientId, state, recordSource)
            : false;
        if (!ok) {
          setSaveFailed(true);
          setSaveStatus(localOk ? "saved" : "idle");
          setClinikoNotice(`The ${recordName} patient file is linked. The report did not save to it.`);
          return false;
        }
        setSaveFailed(false);
        setSaveStatus("saved");
        setLastSavedAt(state.lastSaved);
        setLastCloudSavedAt(state.lastSaved);
        setClinikoNotice(
          recordSource === "halaxy"
            ? "Saved. Documents and the final PDF are added to Halaxy when you upload them."
            : attached
              ? `Saved to ${recordName}.`
              : `Saved. ${recordName} file did not attach — press Save again.`
        );
        return true;
      } catch {
        setSaveFailed(true);
        setSaveStatus("idle");
        return false;
      }
    },
    [buildSaveState, cliniko?.patientId, patientDetails, persistLocalDraftNow]
  );

  /** Persist current draft when a Cliniko patient is linked; no-op success if none. */
  const persistDraftBeforeSwitch = useCallback(async (): Promise<boolean> => {
    if (!cliniko?.patientId) return true;
    return saveReport();
  }, [cliniko?.patientId, saveReport]);

  /**
   * Complete state reset — every clinical field back to empty/defaults.
   * Assessor and report date are preserved (ASD New Report behaviour).
   */
  const clearRelevantLocalDraftKeys = useCallback((patientId: string | null | undefined) => {
    clearLocalEngineDraft(engineLocalDraftKey("adhd", patientId));
    clearLocalEngineDraft(engineLocalDraftKey("adhd", null));
    clearEngineActiveDraftPointer("adhd");
    localDraftKeyRef.current = engineLocalDraftKey("adhd", null);
  }, []);

  const resetAllReportState = useCallback(() => {
    // Close the gate before abort so mid-flight handlers cannot treat the old token as current.
    abortAllGeneration();
    bulkRunRef.current += 1;
    lastHydratedPatientIdRef.current = null;
    suppressAutosaveRef.current = true;
    clearTexlexSectionOpenState();
    setReportEpoch((epoch) => epoch + 1);

    // Clear busy flags here — do not rely on stale generate finally blocks (gated away).
    setSectionGenerating(emptySectionGenerating());
    setFormulationGenerating(false);
    setBulkRunning(false);
    setBulkLabel("");

    setPatientDetails(patientDetailsAfterNewReport());
    setCliniko(null);
    setClinikoIntakeResetKey((key) => key + 1);
    setTodayOpen(true);
    setRawNotes("");
    setCollateralDocs([]);
    setSectionTexts(emptySectionTexts());
    setDivaState("not-administered");
    setCriteriaStates({});
    setSeverityStated("");
    setAsdActive(false);
    setClinicianStatedFraming("");
    setMentalHealthFraming("");
    setMentalHealthGreenLight(false);
    setRecommendationShorthand("");
    setMedicationWanted(false);
    setAssessmentDate("");
    setAssessmentModality("");
    setAttendingParents([]);
    setFormulation("");
    setSaveFailed(false);
    setSaveStatus("idle");
    setLastEditAt(0);
    setLastSavedAt(null);
    setLastCloudSavedAt(null);
    setLocalDraftRestoredNotice(null);
    setDraftResumePrompt(null);
    setClinikoNotice(null);
    setPdfPreviewOpen(false);
    setPdfPreviewError(null);
    setFinalPackageReady(false);
    setReferralContact(null);
    setCorrespondence(null);
    setFinalizeReviewRuns([]);
    setFinalizeReviewing(false);
    setFinalizeReviewError(null);
    setSessionSectionsGenerating(false);
    setPdfBusyMode(null);
    setSendDrawerOpen(false);
    setPdfPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [abortAllGeneration]);

  /** Save + clear clinical content when calendar/search loads a different patient. */
  const prepareClinikoPatientSwitch = useCallback(
    async (_nextPatientId: string) => {
      await persistDraftBeforeSwitch();
      abortAllGeneration();
      bulkRunRef.current += 1;
      lastHydratedPatientIdRef.current = null;
      suppressAutosaveRef.current = true;

      setSectionGenerating(emptySectionGenerating());
      setFormulationGenerating(false);
      setBulkRunning(false);
      setBulkLabel("");

      setRawNotes("");
      setCollateralDocs([]);
      setSectionTexts(emptySectionTexts());
      setDivaState("not-administered");
      setCriteriaStates({});
      setSeverityStated("");
      setAsdActive(false);
      setClinicianStatedFraming("");
      setMentalHealthFraming("");
      setMentalHealthGreenLight(false);
      setRecommendationShorthand("");
      setMedicationWanted(false);
      setAssessmentDate("");
      setAssessmentModality("");
      setAttendingParents([]);
      setFormulation("");
      setFinalPackageReady(false);
      setFinalizeReviewRuns([]);
      setFinalizeReviewError(null);
      setSaveFailed(false);
      setSaveStatus("idle");
      setLastEditAt(0);
      setLastSavedAt(null);
      setLastCloudSavedAt(null);
      setLocalDraftRestoredNotice(null);
      setDraftResumePrompt(null);
    },
    [abortAllGeneration, persistDraftBeforeSwitch]
  );

  const startNewReport = useCallback(async () => {
    setWorkflowBusy(true);
    const hadLinkedPatient = Boolean(cliniko?.patientId);
    const previousPatientId = cliniko?.patientId ?? null;
    try {
      const saved = await persistDraftBeforeSwitch();
      if (!saved) {
        setClinikoNotice(
          "Could not save the current draft. Fix save or retry before starting a new report."
        );
        return;
      }
      // Cloud save keeps the prior patient draft; clear local safety-net keys for a clean slate.
      clearRelevantLocalDraftKeys(previousPatientId);
      resetAllReportState();
      setClinikoNotice(
        hadLinkedPatient
          ? "New report started. Previous draft saved for the prior Cliniko patient."
          : "New report started."
      );
    } finally {
      setWorkflowBusy(false);
    }
  }, [
    clearRelevantLocalDraftKeys,
    cliniko?.patientId,
    persistDraftBeforeSwitch,
    resetAllReportState,
  ]);

  const anySectionGenerating = Object.values(sectionGenerating).some(Boolean);
  const generationBusy =
    bulkRunning ||
    formulationGenerating ||
    anySectionGenerating ||
    pdfDownloading ||
    workflowBusy;

  const handleNewReportClick = useCallback(() => {
    if (generationBusy) return;
    if (draftIsEffectivelyEmpty) {
      void startNewReport();
      return;
    }
    if (skipNewReportConfirmSession) {
      void startNewReport();
      return;
    }
    setNewReportModalOpen(true);
  }, [
    draftIsEffectivelyEmpty,
    generationBusy,
    skipNewReportConfirmSession,
    startNewReport,
  ]);

  const handleConfirmNewReport = useCallback(() => {
    if (generationBusy) return;
    setNewReportModalOpen(false);
    void startNewReport();
  }, [generationBusy, startNewReport]);

  const handleChangePatientRequest = useCallback(async () => {
    if (generationBusy) return;
    setWorkflowBusy(true);
    try {
      const saved = await persistDraftBeforeSwitch();
      if (!saved) {
        setClinikoNotice(
          "Could not save the current draft. Fix save or retry before changing patient."
        );
        return;
      }
      // Keep prior patient local draft under adhd:{id}; clear only the unassigned safety net /
      // active pointer so remount cannot re-open the previous patient after Change patient.
      persistLocalDraftNow();
      clearLocalEngineDraft(engineLocalDraftKey("adhd", null));
      clearEngineActiveDraftPointer("adhd");
      resetAllReportState();
      setClinikoNotice("Draft saved. Select the next Cliniko patient.");
    } finally {
      setWorkflowBusy(false);
    }
  }, [
    generationBusy,
    persistDraftBeforeSwitch,
    persistLocalDraftNow,
    resetAllReportState,
  ]);

  const buildAdhdPdfDraft = useCallback((): AdhdPdfDraft => {
    return {
      patientDetails: {
        clientName: patientDetails.clientName,
        dob: patientDetails.dob,
        yearLevel: patientDetails.yearLevel,
        school: patientDetails.school,
        reportDate: patientDetails.reportDate,
        assessor: patientDetails.assessor,
        pronouns: patientDetails.pronouns,
        parent1: patientDetails.parent1,
        parent2: patientDetails.parent2,
        phone: patientDetails.phone,
        address: patientDetails.address,
        referringPractitioner: patientDetails.referringPractitioner,
      },
      assessmentDate,
      assessmentModality,
      attendingParents,
      presentingConcerns: sectionTexts["presenting-concerns"] ?? "",
      background: {
        pregnancyBirth: sectionTexts["background-pregnancy-birth"] ?? "",
        earlyDevelopment: sectionTexts["background-early-development"] ?? "",
        educationalHistory: sectionTexts["background-educational-history"] ?? "",
        emotionalBehaviouralSensory:
          sectionTexts["background-emotional-behavioural-sensory"] ?? "",
      },
      collateralSummary: sectionTexts["collateral-summary"] ?? "",
      formulation,
      recommendations: sectionTexts.recommendations ?? "",
      limitationsText: TEXLEX_LIMITATIONS,
    };
  }, [
    assessmentDate,
    assessmentModality,
    attendingParents,
    formulation,
    patientDetails,
    sectionTexts,
  ]);

  const buildAdhdPdfBlob = useCallback(async (): Promise<{ blob: Blob; filename: string }> => {
    const [{ pdf }, { AdhdPdfDocument }] = await Promise.all([
      import("@react-pdf/renderer"),
      import("./pdf/AdhdPdfDocument"),
    ]);
    const draft = buildAdhdPdfDraft();
    const logoSrc = resolveTexlexPublicAsset(TEXLEX_LOGO_PATH);
    let signatureSrc = await resolveTexlexSignatureSrc();
    let blob: Blob;
    try {
      blob = await pdf(
        <AdhdPdfDocument draft={draft} logoSrc={logoSrc} signatureSrc={signatureSrc} />
      ).toBlob();
    } catch (firstError) {
      console.warn(
        "ADHD PDF export: first attempt failed, retrying without signature image.",
        firstError
      );
      signatureSrc = null;
      blob = await pdf(
        <AdhdPdfDocument draft={draft} logoSrc={logoSrc} signatureSrc={signatureSrc} />
      ).toBlob();
    }
    const stem = safeFilenamePart(
      (cliniko?.connectedName ?? "").trim() || draft.patientDetails.clientName
    );
    const filename = `${stem}-ADHDReport-${draft.patientDetails.reportDate || todayIso()}.pdf`;
    return { blob, filename };
  }, [buildAdhdPdfDraft, cliniko?.connectedName]);

  const triggerPdfDownload = useCallback((blob: Blob, filename: string) => {
    downloadBlob(blob, filename);
  }, []);

  const closePdfPreview = useCallback(() => {
    setPdfPreviewOpen(false);
    setPdfPreviewError(null);
    setPdfPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  const handlePreviewPdf = useCallback(async () => {
    if (pdfBusyMode !== null) return;
    setPdfBusyMode("preview");
    setPdfPreviewOpen(true);
    setPdfPreviewError(null);
    try {
      const { blob } = await buildAdhdPdfBlob();
      const url = URL.createObjectURL(blob);
      setPdfPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (error) {
      console.error("ADHD PDF preview failed:", error);
      setPdfPreviewError("Could not prepare the preview. Please try again.");
    } finally {
      setPdfBusyMode(null);
    }
  }, [buildAdhdPdfBlob, pdfBusyMode]);

  const downloadOnly = useCallback(async () => {
    if (pdfBusyMode !== null) return;
    setPdfBusyMode("only");
    setPdfPreviewOpen(true);
    setPdfPreviewError(null);
    try {
      const { blob, filename } = await buildAdhdPdfBlob();
      triggerPdfDownload(blob, filename);
      const url = URL.createObjectURL(blob);
      setPdfPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setClinikoNotice(`Downloaded — not saved to ${practiceLabel(cliniko?.source)}.`);
    } catch (error) {
      console.error("ADHD PDF export failed:", error);
      setClinikoNotice("Could not prepare the PDF. Please try again.");
    } finally {
      setPdfBusyMode(null);
    }
  }, [buildAdhdPdfBlob, cliniko?.source, pdfBusyMode, triggerPdfDownload]);

  const downloadAndSave = useCallback(async () => {
    if (pdfBusyMode !== null) return;
    if (!finalizeReviewRuns.length) {
      document.getElementById("finalize-review")?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.alert("Run Finalize review and clear blocking findings before Final PDF.");
      return;
    }
    const latest = finalizeReviewRuns[finalizeReviewRuns.length - 1]!;
    if (latest.summary.openBlockingCount > 0) {
      document.getElementById("finalize-review")?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.alert("Clear blocking Finalize review findings before Final PDF.");
      return;
    }
    setPdfBusyMode("save");
    setPdfPreviewOpen(true);
    setPdfPreviewError(null);
    try {
      const { blob, filename } = await buildAdhdPdfBlob();
      triggerPdfDownload(blob, filename);
      const previewUrl = URL.createObjectURL(blob);
      setPdfPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return previewUrl;
      });

      // Mirror ASD Download finalise: same PDF bytes → base64 → /api/cliniko/files
      const finalisePatientId = cliniko?.patientId;
      const recordName = practiceLabel(cliniko?.source);
      if (!finalisePatientId) {
        setFinalPackageReady(true);
        setClinikoNotice(
          `PDF downloaded. Load a ${recordName} patient to save the report to ${recordName} — Send is unlocked.`
        );
        globalThis.setTimeout(() => {
          document.getElementById("texlex-send")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 250);
        return;
      }
      try {
        const buf = await blob.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
        const base64 = btoa(binary);
        const uploadRes = await fetch(`${practiceApiBase(cliniko?.source)}/files`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patientId: finalisePatientId,
            filename,
            content: base64,
            contentType: "application/pdf",
            encoding: "base64",
            description: "Texlex ADHD report",
            createTask: cliniko?.source === "halaxy",
            taskTitle: "Review final ADHD report PDF",
          }),
        });
        const data = (await uploadRes.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          taskCreated?: boolean;
          taskError?: string | null;
        } | null;
        if (!uploadRes.ok || data?.success === false) {
          throw new Error(data?.error || `${recordName} PDF upload failed`);
        }
        const taskLine =
          cliniko?.source === "halaxy"
            ? data?.taskCreated
              ? " Task created in Halaxy."
              : data?.taskError
                ? ` ${data.taskError}`
                : ""
            : "";
        setClinikoNotice(`Report saved to ${recordName}.${taskLine} Send unlocked.`);
      } catch (uploadErr) {
        console.error(`${recordName} PDF upload failed (download succeeded):`, uploadErr);
        setClinikoNotice(
          `Couldn't save report to ${recordName} — PDF was still downloaded. Send is unlocked.`
        );
      }
      setFinalPackageReady(true);
      globalThis.setTimeout(() => {
        document.getElementById("texlex-send")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 250);
    } catch (error) {
      console.error("ADHD PDF export failed:", error);
      setClinikoNotice("Could not prepare the PDF. Please try again.");
    } finally {
      setPdfBusyMode(null);
    }
  }, [buildAdhdPdfBlob, cliniko?.patientId, cliniko?.source, finalizeReviewRuns, pdfBusyMode, triggerPdfDownload]);

  const letterMergeFields = useMemo((): LetterMergeFields => {
    const modality =
      assessmentModality === "in-clinic"
        ? "in-clinic"
        : assessmentModality === "virtual"
          ? "via secure video (telehealth virtual care)"
          : "";
    const severity = severityStated.trim();
    return {
      clientName: patientDetails.clientName.trim(),
      clientFirstName: clientFirstName(patientDetails.clientName),
      pronouns: patientDetails.pronouns.trim(),
      dob: patientDetails.dob.trim(),
      chronologicalAge: computeChronologicalAge(patientDetails.dob),
      parent1: patientDetails.parent1.trim(),
      parent2: patientDetails.parent2.trim(),
      school: patientDetails.school.trim(),
      yearLevel: patientDetails.yearLevel.trim(),
      referringPractitioner: patientDetails.referringPractitioner.trim(),
      referringPractitionerType: patientDetails.referringPractitionerType.trim(),
      assessor: patientDetails.assessor.trim() || DEFAULT_ASSESSOR,
      reportDate: patientDetails.reportDate.trim(),
      assessmentModality: modality,
      diagnosticConclusionLabel: severity
        ? `ADHD assessment — ${severity}`
        : "ADHD assessment completed",
      severityLine: severity ? `Clinician severity / presentation: ${severity}.` : "",
      practiceName: TEXLEX_SIGNATURE.practice,
      practicePhone: "",
      pathway: "adhd",
    };
  }, [assessmentModality, patientDetails, severityStated]);

  const sendRecipientBuckets = useMemo(
    () => ({
      parentEmails: parseRecipientList(
        [patientDetails.parentEmail, patientDetails.parent2Email].filter(Boolean).join(", ")
      ),
      clinicianEmails: parseRecipientList(patientDetails.referringPractitionerEmail),
    }),
    [
      patientDetails.parentEmail,
      patientDetails.parent2Email,
      patientDetails.referringPractitionerEmail,
    ]
  );

  const buildReportPdfBase64ForSend = useCallback(async () => {
    const { blob, filename } = await buildAdhdPdfBlob();
    const buf = await blob.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
    return { filename, contentBase64: btoa(binary) };
  }, [buildAdhdPdfBlob]);

  const buildLetterPdfBase64ForSend = useCallback(
    async (args: { kind: LetterKind; body: string }) => {
      const [{ pdf }, { TexlexLetterPdfDocument }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/app/asd-engine/report/pdf/TexlexLetterPdfDocument"),
      ]);
      const logoSrc = resolveTexlexPublicAsset(TEXLEX_LOGO_PATH);
      let signatureSrc = await resolveTexlexSignatureSrc();
      let blob: Blob;
      try {
        blob = await pdf(
          <TexlexLetterPdfDocument
            kind={args.kind}
            body={args.body}
            fields={letterMergeFields}
            logoSrc={logoSrc}
            signatureSrc={signatureSrc}
          />
        ).toBlob();
      } catch (firstError) {
        console.warn("ADHD letter PDF: retry without signature image.", firstError);
        signatureSrc = null;
        blob = await pdf(
          <TexlexLetterPdfDocument
            kind={args.kind}
            body={args.body}
            fields={letterMergeFields}
            logoSrc={logoSrc}
            signatureSrc={signatureSrc}
          />
        ).toBlob();
      }
      const buf = await blob.arrayBuffer();
      let binary = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
      const stem = safeFilenamePart(letterMergeFields.clientName || "client");
      const kindSlug = args.kind.replace(/_/g, "-");
      const filename = `${stem}-TexlexLetter-${kindSlug}-${letterMergeFields.reportDate || "draft"}.pdf`;
      return { filename, contentBase64: btoa(binary) };
    },
    [letterMergeFields]
  );

  const scrollToSend = useCallback(() => {
    document.getElementById("texlex-send")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const scrollToFinalizeReview = useCallback(() => {
    document.getElementById("finalize-review")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const finalPdfUnlocked = useMemo(() => {
    if (!finalizeReviewRuns.length) return false;
    const latest = finalizeReviewRuns[finalizeReviewRuns.length - 1]!;
    return latest.summary.openBlockingCount === 0;
  }, [finalizeReviewRuns]);

  const runFinalizeReview = useCallback(async () => {
    setFinalizeReviewing(true);
    setFinalizeReviewError(null);
    touch();
    try {
      const sections = buildAdhdReviewSections({
        presentingConcerns: sectionTexts["presenting-concerns"] ?? "",
        background: {
          pregnancyBirth: sectionTexts["background-pregnancy-birth"] ?? "",
          earlyDevelopment: sectionTexts["background-early-development"] ?? "",
          educationalHistory: sectionTexts["background-educational-history"] ?? "",
          emotionalBehaviouralSensory:
            sectionTexts["background-emotional-behavioural-sensory"] ?? "",
        },
        collateralSummary: sectionTexts["collateral-summary"] ?? "",
        clinicalFormulation: formulation,
        recommendations: sectionTexts.recommendations ?? "",
        limitationsText: TEXLEX_LIMITATIONS,
      });

      const diagnosticNote = [
        severityStated.trim() ? `Severity/presentation: ${severityStated.trim()}` : "",
        asdActive ? "ASD differential flagged active" : "",
        clinicianStatedFraming.trim() ? `Clinician framing: ${clinicianStatedFraming.trim()}` : "",
      ]
        .filter(Boolean)
        .join(" · ") || "ADHD assessment";

      const res = await fetch("/api/generate/finalize-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pathway: "adhd",
          patientDetails: {
            ...patientDetails,
            assessmentModality,
            assessmentDates: assessmentDate.trim() ? [assessmentDate.trim()] : [],
          },
          diagnosticConclusion: diagnosticNote,
          confirmedLevelA: null,
          confirmedLevelB: null,
          expectedFormulationOpening: "",
          ratingsAssigned: {},
          sections,
        }),
      });
      const data = (await res.json()) as { run?: ReviewRun; error?: string };
      if (!res.ok || !data.run) {
        throw new Error(data.error || "Finalize review failed");
      }
      setFinalizeReviewRuns((prev) => [...prev, data.run!].slice(-20));
      scrollToFinalizeReview();
    } catch (err) {
      setFinalizeReviewError(err instanceof Error ? err.message : "Finalize review failed");
    } finally {
      setFinalizeReviewing(false);
    }
  }, [
    assessmentDate,
    assessmentModality,
    asdActive,
    clinicianStatedFraming,
    formulation,
    patientDetails,
    scrollToFinalizeReview,
    sectionTexts,
    severityStated,
    touch,
  ]);

  const updateLatestFindingStatus = useCallback(
    (findingId: string, status: ReviewFinding["status"]) => {
      touch();
      setFinalizeReviewRuns((prev) => {
        if (!prev.length) return prev;
        const next = [...prev];
        const last = { ...next[next.length - 1]! };
        last.findings = last.findings.map((f) =>
          f.id === findingId ? { ...f, status, decidedAt: new Date().toISOString() } : f
        );
        last.summary = computeReviewSummary(last.findings);
        next[next.length - 1] = last;
        return next;
      });
    },
    [touch]
  );

  const applyFinalizeFinding = useCallback(
    (finding: ReviewFinding) => {
      const key =
        finding.sectionId === "clinical-formulation"
          ? null
          : finding.sectionId === "collateral"
            ? "collateral-summary"
            : finding.sectionId;
      const current =
        finding.sectionId === "clinical-formulation" ? formulation : key ? (sectionTexts[key as SectionId] ?? "") : "";
      const next = placeReviewAlternative(current, finding);
      if (next == null) {
        setFinalizeReviewError("That alternative could not be placed in the section. The report text is unchanged.");
        return false;
      }
      if (finding.sectionId === "clinical-formulation") setFormulation(next);
      else if (key) setSectionTexts((prev) => ({ ...prev, [key]: next }));
      setFinalizeReviewError(null);
      updateLatestFindingStatus(finding.id, "resolved");
      document.getElementById(finding.sectionId)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return true;
    },
    [formulation, sectionTexts, updateLatestFindingStatus]
  );

  const applyAdhdSavedState = useCallback((state: AdhdSavedState, opts?: { restoreCliniko?: boolean }) => {
    // When restoring under an already-linked Cliniko patient, keep live demographics
    // so a polluted draft cannot rename Emma Pate → Jessica Little.
    if (opts?.restoreCliniko) {
      setPatientDetails({
        ...patientDetailsAfterNewReport(),
        ...(state.patientDetails ?? {}),
        assessmentType: state.patientDetails?.assessmentType || "ADHD",
        assessor: state.patientDetails?.assessor?.trim() || DEFAULT_ASSESSOR,
        reportDate: state.patientDetails?.reportDate?.trim() || todayIso(),
      });
      setCliniko(state.cliniko ?? null);
      if (state.cliniko?.patientId) {
        lastHydratedPatientIdRef.current = state.cliniko.patientId;
      }
    }
    setRawNotes(typeof state.rawNotes === "string" ? state.rawNotes : "");
    setCollateralDocs(
      state.collateralDocs !== undefined
        ? migrateCollateralDocsFromStorage(state.collateralDocs)
        : []
    );
    setDivaState(state.divaState ?? "not-administered");
    setCriteriaStates(state.criteriaStates ?? {});
    setSeverityStated(typeof state.severityStated === "string" ? state.severityStated : "");
    setAsdActive(typeof state.asdActive === "boolean" ? state.asdActive : false);
    setClinicianStatedFraming(
      typeof state.clinicianStatedFraming === "string" ? state.clinicianStatedFraming : ""
    );
    setMentalHealthFraming(
      typeof state.mentalHealthFraming === "string" ? state.mentalHealthFraming : ""
    );
    setMentalHealthGreenLight(
      typeof state.mentalHealthGreenLight === "boolean" ? state.mentalHealthGreenLight : false
    );
    setRecommendationShorthand(
      typeof state.recommendationShorthand === "string" ? state.recommendationShorthand : ""
    );
    setMedicationWanted(typeof state.medicationWanted === "boolean" ? state.medicationWanted : false);
    setAssessmentDate(typeof state.assessmentDate === "string" ? state.assessmentDate : "");
    setAssessmentModality(
      state.assessmentModality === "in-clinic" || state.assessmentModality === "virtual"
        ? state.assessmentModality
        : ""
    );
    setAttendingParents(
      Array.isArray(state.attendingParents)
        ? state.attendingParents.filter(
            (p): p is AttendingParent => p === "mother" || p === "father"
          )
        : []
    );
    setFormulation(typeof state.formulation === "string" ? state.formulation : "");

    const savedSections = state.sectionTexts ?? state.sectionText;
    const nextSections = emptySectionTexts();
    if (savedSections) {
      for (const section of SHARED_SECTIONS) {
        const value = savedSections[section.id];
        if (typeof value === "string") nextSections[section.id] = value;
      }
    }
    setSectionTexts(nextSections);
    if (typeof state.lastSaved === "string") setLastSavedAt(state.lastSaved);
    setFinalPackageReady(state.finalPackageReady === true);
    setReferralContact(parseReferralContact(state.referralContact));
    setCorrespondence(parseCorrespondence(state.correspondence));
    if (Array.isArray(state.finalizeReviewRuns)) {
      setFinalizeReviewRuns(state.finalizeReviewRuns.slice(-20) as ReviewRun[]);
    }
    setSaveFailed(false);
    setSaveStatus("saved");
  }, []);

  const resumeDraftFromName = useCallback(
    (hit: NamedDraftHit) => {
      suppressAutosaveRef.current = true;
      applyAdhdSavedState(hit.state as AdhdSavedState, { restoreCliniko: true });
      if (hit.patientId) {
        lastHydratedPatientIdRef.current = hit.patientId;
        const key = engineLocalDraftKey("adhd", hit.patientId);
        if (draftMatchesStorageKey("adhd", key, hit.state as AdhdSavedState)) {
          writeLocalEngineDraft("adhd", key, { ...hit.state, engine: "adhd" });
        }
      }
      setDraftResumePrompt(null);
      setClinikoNotice(`Resumed saved report for ${hit.clientName || "this client"}.`);
    },
    [applyAdhdSavedState]
  );

  const applyImportedReport = useCallback(
    (importedRaw: TexlexImportedReport, opts: { overwritePatientDetails: boolean }) => {
      touch();
      const imported = finalizeImportedReport(importedRaw);
      const s = imported.sections;
      setSectionTexts((prev) => ({
        ...prev,
        ...(s.presentingConcerns ? { "presenting-concerns": s.presentingConcerns } : {}),
        ...(s.pregnancyBirth ? { "background-pregnancy-birth": s.pregnancyBirth } : {}),
        ...(s.earlyDevelopment ? { "background-early-development": s.earlyDevelopment } : {}),
        ...(s.educationalHistory ? { "background-educational-history": s.educationalHistory } : {}),
        ...(s.emotionalBehaviouralSensory
          ? { "background-emotional-behavioural-sensory": s.emotionalBehaviouralSensory }
          : {}),
        ...(s.collateralSummary ? { "collateral-summary": s.collateralSummary } : {}),
        ...(s.recommendations ? { recommendations: s.recommendations } : {}),
      }));
      if (s.formulation?.trim()) setFormulation(s.formulation);
      setPatientDetails((prev) => {
        const next = { ...prev };
        const fill = (key: keyof PatientDetails, value?: string) => {
          if (!value?.trim()) return;
          if (opts.overwritePatientDetails || !String(prev[key] ?? "").trim()) {
            (next as Record<string, unknown>)[key] = value.trim();
          }
        };
        const d = imported.patientDetails;
        fill("clientName", d.clientName);
        fill("dob", d.dob);
        fill("pronouns", d.pronouns);
        fill("yearLevel", d.yearLevel);
        fill("school", d.school);
        fill("parent1", d.parent1);
        fill("parent2", d.parent2);
        fill("phone", d.phone);
        fill("address", d.address);
        fill("referringPractitioner", d.referringPractitioner);
        fill("assessor", d.assessor);
        fill("reportDate", d.reportDate);
        return next;
      });
      if (imported.patientDetails.assessmentDate?.trim()) {
        if (opts.overwritePatientDetails || !assessmentDate.trim()) {
          setAssessmentDate(imported.patientDetails.assessmentDate.trim());
        }
      }
      setClinikoNotice(
        `Imported ${imported.filledSectionLabels.length} section(s) from finished report (${imported.confidence} confidence). Fix typos, then Preview / Download.`
      );
    },
    [assessmentDate, touch]
  );

  const fillClientDetailsFromNotes = useCallback(() => {
    const extracted = extractClientDemographicsFromNotes(rawNotes);
    const found = Object.values(extracted).some((value) => value?.trim());
    if (!found) {
      setClinikoNotice("The notes do not state a name, date of birth, school, year level, or parent.");
      return;
    }
    const { next, filled } = fillEmptyClientFields(patientDetails, extracted);
    if (!filled.length) {
      setClinikoNotice("Client details already has those facts. Empty fields were left as they are.");
      return;
    }
    touch();
    setPatientDetails(next);
    setClinikoNotice(`Filled from the raw notes: ${filled.join(", ")}.`);
  }, [patientDetails, rawNotes, touch]);

  // Silent localStorage restore on mount (navigation / crash safety net).
  useEffect(() => {
    if (localDraftHydratedRef.current) return;
    localDraftHydratedRef.current = true;
    const activeKey =
      readEngineActiveDraftKey("adhd") ?? engineLocalDraftKey("adhd", null);
    const draft = readLocalEngineDraft<AdhdSavedState>(activeKey);
    if (
      !draft ||
      !draftMatchesStorageKey("adhd", activeKey, draft) ||
      !adhdSavedStateHasResumableContent(draft)
    ) {
      return;
    }
    suppressAutosaveRef.current = true;
    applyAdhdSavedState(draft, { restoreCliniko: true });
    // Local restore is not a Supabase confirmed-save — keep tab-close warning armed.
    setLastEditAt(Date.now());
    localDraftKeyRef.current = activeKey;
    setLocalDraftRestoredNotice({
      lastSaved: draft.lastSaved ?? new Date().toISOString(),
      storageKey: activeKey,
    });
  }, [applyAdhdSavedState]);

  const persistLocalDraftNowRef = useRef(persistLocalDraftNow);
  persistLocalDraftNowRef.current = persistLocalDraftNow;
  const buildSaveStateRef = useRef(buildSaveState);
  buildSaveStateRef.current = buildSaveState;
  const addressCloudReadyRef = useRef(false);
  const addressSaveKey = JSON.stringify({
    correspondence,
    parentEmail: patientDetails.parentEmail,
    parent2Email: patientDetails.parent2Email,
    referringPractitionerEmail: patientDetails.referringPractitionerEmail,
    referralEmail: referralContact?.email ?? "",
  });

  useEffect(() => {
    if (!localDraftHydratedRef.current) return;
    if (!addressCloudReadyRef.current) {
      addressCloudReadyRef.current = true;
      return;
    }
    const patientId = cliniko?.patientId;
    if (!patientId) return;
    const timer = window.setTimeout(() => {
      const state = { ...buildSaveStateRef.current(), lastSaved: new Date().toISOString() };
      void saveReportStateForEngine("adhd", patientId, state).then((ok) => {
        if (ok) setLastCloudSavedAt(state.lastSaved);
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [addressSaveKey, cliniko?.patientId]);

  // Continuous localStorage autosave (debounced). Does not replace Supabase confirmed-save.
  useEffect(() => {
    if (!localDraftHydratedRef.current) return;
    if (suppressAutosaveRef.current) {
      suppressAutosaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      persistLocalDraftNow();
    }, AUTO_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [persistLocalDraftNow]);

  // Flush pending edits on unmount (SPA nav) so the debounce window cannot drop the last keystrokes.
  useEffect(() => {
    return () => {
      persistLocalDraftNowRef.current();
    };
  }, []);

  // Warn on tab close/reload when edits are newer than the last Supabase save.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (lastEditAt <= 0) return;
      const cloudMs = lastCloudSavedAt ? Date.parse(lastCloudSavedAt) : 0;
      if (!Number.isFinite(cloudMs) || lastEditAt > cloudMs) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [lastCloudSavedAt, lastEditAt]);

  const clinicalWorkingSnapshotRef = useRef({
    rawNotes,
    collateralDocs,
    divaState,
    criteriaStates,
    severityStated,
    asdActive,
    clinicianStatedFraming,
    mentalHealthFraming,
    mentalHealthGreenLight,
    recommendationShorthand,
    medicationWanted,
    assessmentDate,
    assessmentModality,
    attendingParents,
    formulation,
    sectionTexts,
  });
  clinicalWorkingSnapshotRef.current = {
    rawNotes,
    collateralDocs,
    divaState,
    criteriaStates,
    severityStated,
    asdActive,
    clinicianStatedFraming,
    mentalHealthFraming,
    mentalHealthGreenLight,
    recommendationShorthand,
    medicationWanted,
    assessmentDate,
    assessmentModality,
    attendingParents,
    formulation,
    sectionTexts,
  };

  // Supabase resume banner when a Cliniko patient is loaded and there is no matching local draft.
  useEffect(() => {
    if (clinikoPatientLoadLockRef.current > 0) return;
    const patientId = cliniko?.patientId;
    if (!patientId) {
      setDraftResumePrompt(null);
      return;
    }
    if (lastHydratedPatientIdRef.current === patientId) return;

    const localKey = engineLocalDraftKey("adhd", patientId);
    const localDraft = readLocalEngineDraft<AdhdSavedState>(localKey);
    if (
      localDraft &&
      draftMatchesStorageKey("adhd", localKey, localDraft) &&
      adhdSavedStateHasResumableContent(localDraft)
    ) {
      // Prefer local safety-net when clinical UI is still empty (e.g. after Change patient).
      // Ignore collateral-only content so calendar file import does not block notes restore.
      const snapshot = clinicalWorkingSnapshotRef.current;
      const clinicalEmpty = !adhdHasClinicalWorkingContent({
        ...snapshot,
        collateralDocs: [],
      });
      if (clinicalEmpty) {
        suppressAutosaveRef.current = true;
        applyAdhdSavedState(localDraft, { restoreCliniko: false });
        setLocalDraftRestoredNotice({
          lastSaved: localDraft.lastSaved ?? new Date().toISOString(),
          storageKey: localKey,
        });
      }
      lastHydratedPatientIdRef.current = patientId;
      return;
    }

    let cancelled = false;
    void (async () => {
      const remote = await fetchReportStateForEngine<AdhdSavedState>("adhd", patientId);
      if (cancelled) return;
      // Mark hydrated only after the fetch settles so Strict Mode remounts can retry.
      lastHydratedPatientIdRef.current = patientId;
      if (!remote) return;
      if (remote.state.engine && remote.state.engine !== "adhd") return;
      if (!adhdSavedStateHasResumableContent(remote.state)) return;

      const patientLabel =
        cliniko?.connectedName?.trim() ||
        remote.state.patientDetails?.clientName?.trim() ||
        "this patient";
      const lastSavedLabel = formatDraftSavedAgo(
        remote.state.lastSaved ?? remote.updatedAt,
        Date.now()
      );
      setDraftResumePrompt({
        patientLabel,
        lastSavedLabel,
        stored: remote.state,
        patientId,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    applyAdhdSavedState,
    cliniko?.connectedName,
    cliniko?.patientId,
    clinikoPatientLoadGate,
  ]);

  const discardLocalDraftRestored = useCallback(() => {
    if (localDraftRestoredNotice) {
      clearLocalEngineDraft(localDraftRestoredNotice.storageKey);
    }
    clearRelevantLocalDraftKeys(cliniko?.patientId ?? null);
    resetAllReportState();
  }, [
    clearRelevantLocalDraftKeys,
    cliniko?.patientId,
    localDraftRestoredNotice,
    resetAllReportState,
  ]);

  const statusLabel = saveFailed
    ? "Save failed"
    : saveStatus === "saving"
      ? "Saving..."
      : saveStatus === "saved"
        ? lastSavedAt
          ? `Saved ${formatDraftSavedAgo(lastSavedAt)}`
          : "Saved"
        : lastEditAt > 0
          ? "Unsaved changes"
          : "";

  return (
    <div className="texlex-report texlex-desk texlex-surface min-h-screen bg-[#102033] font-[family-name:var(--font-geist-sans,system-ui,Inter,sans-serif)] text-[23px] leading-[1.6] text-[#f4f8fc]">
      <TexlexReportHeader
        clientName={patientDetails.clientName}
        assessmentLabel="ADHD assessment"
        recordLabel={practiceLabel(cliniko?.source)}
        statusLabel={
          workflowBusy
            ? "Saving draft…"
            : bulkRunning
              ? bulkLabel || "Generating…"
              : statusLabel
        }
        workflowStatus={finalPdfUnlocked ? "ready" : "draft"}
        saveFailed={saveFailed}
        editing={lastEditAt > 0 && saveStatus !== "saved"}
        pdfDownloading={pdfDownloading || bulkRunning || workflowBusy}
        pdfBusyMode={pdfBusyMode as TexlexPdfBusyMode}
        onDownloadOnly={() => void downloadOnly()}
        onDownloadAndSave={() => void downloadAndSave()}
        onPreviewPdf={() => void handlePreviewPdf()}
        onNewReport={handleNewReportClick}
        onSaveDraft={() => void saveReport()}
        onFinalizeReview={() => {
          scrollToFinalizeReview();
          if (!finalizeReviewRuns.length && !finalizeReviewing) void runFinalizeReview();
        }}
        finalPdfUnlocked={finalPdfUnlocked}
        onFinalPdfDownload={() => {
          if (!finalPdfUnlocked) {
            scrollToFinalizeReview();
            window.alert(`Clear Review blockers before saving the final PDF to ${practiceLabel(cliniko?.source)}.`);
            return;
          }
          void downloadAndSave();
        }}
        sendUnlocked={finalPdfUnlocked}
        onOpenSend={() => {
          setSendDrawerOpen(true);
        }}
        onGenerateAll={() => void generateAllSections()}
        generateAllBusy={bulkRunning}
        onToggleToday={() => setTodayOpen((v) => !v)}
        todayOpen={todayOpen}
        engineHomeHref="/adhd-engine"
        restoreNotice={
          localDraftRestoredNotice
            ? {
                message: `Draft restored — last saved ${formatLocalDraftClockTime(localDraftRestoredNotice.lastSaved)}`,
                onDiscard: discardLocalDraftRestored,
              }
            : null
        }
      />

      {clinikoNotice ? (
        <div className="flex justify-center px-6 pt-3">
          <div className="w-full max-w-[1760px] rounded-xl border border-[#2c455f] bg-[#16324c] px-4 py-2.5 text-[16px] text-[#eaf1f8]">
            {clinikoNotice}
          </div>
        </div>
      ) : null}

      {draftResumePrompt ? (
        <div
          className="border-b border-[#2c455f] bg-[#12263a] px-6 py-3.5"
          role="dialog"
          aria-label="Resume draft"
        >
          <div className="mx-auto flex max-w-[1760px] flex-wrap items-center justify-between gap-3">
            <p className="text-[16px] text-[#c5d4e4]">
              Resume previous draft for {draftResumePrompt.patientLabel}? Last saved{" "}
              {draftResumePrompt.lastSavedLabel}.
            </p>
            <div className="flex shrink-0 items-center gap-4">
              <Button
                type="button"
                size="sm"
                className="h-9 px-4 text-[15px]"
                onClick={() => {
                  const stored = draftResumePrompt.stored;
                  applyAdhdSavedState(stored);
                  if (typeof stored.lastSaved === "string") {
                    setLastCloudSavedAt(stored.lastSaved);
                  }
                  const key = engineLocalDraftKey("adhd", draftResumePrompt.patientId);
                  if (draftMatchesStorageKey("adhd", key, stored)) {
                    writeLocalEngineDraft("adhd", key, { ...stored, engine: "adhd" });
                    clearLocalEngineDraft(engineLocalDraftKey("adhd", null));
                  }
                  setDraftResumePrompt(null);
                  setClinikoNotice(`Resumed draft for ${draftResumePrompt.patientLabel}`);
                }}
              >
                Resume
              </Button>
              <button
                type="button"
                className="text-[15px] font-semibold text-[#9fc3f2] underline-offset-4 hover:underline"
                onClick={() => setDraftResumePrompt(null)}
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="mx-auto flex max-w-[1760px] gap-6 px-5 py-6 pb-20">
        <AdhdReportSidebarNav />

        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-[1180px] space-y-5 text-[23px] leading-[1.55]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#2c455f]/80 bg-[#12263a]/70 px-4 py-2.5 text-[13px] text-[#9eb2c6]">
              <span>
                Presentation{" "}
                <span className="font-semibold text-[#eaf1f8]">
                  {pipeline.presentation.presentation ?? "Held open"}
                </span>
              </span>
              <span>
                IA{" "}
                <span className="font-semibold text-[#eaf1f8]">
                  {pipeline.counts.inattentionMet}/{pipeline.counts.inattentionTotal}
                </span>
              </span>
              <span>
                HI{" "}
                <span className="font-semibold text-[#eaf1f8]">
                  {pipeline.counts.hyperactivityMet}/{pipeline.counts.hyperactivityTotal}
                </span>
              </span>
              <span>Threshold {pipeline.presentation.threshold}</span>
            </div>

            {todayOpen ? (
              <section id="cliniko-calendar">
                <ClinikoIntakeCard
                  key={clinikoIntakeResetKey}
                  inputClass={INPUT_CLASS}
                  patientDetails={patientDetails as AsdPatientDetails}
                  setPatientDetails={
                    setPatientDetails as unknown as Dispatch<SetStateAction<AsdPatientDetails>>
                  }
                  cliniko={cliniko}
                  setCliniko={setCliniko}
                  onTouch={touch}
                  onLoaded={(message) => {
                    setClinikoNotice(message);
                    setTodayOpen(false);
                  }}
                  onError={(message) => setClinikoNotice(message)}
                  onChangePatientRequest={handleChangePatientRequest}
                  changePatientDisabled={generationBusy}
                  collateralDocs={collateralDocs}
                  setCollateralDocs={setCollateralDocs}
                  collateralSummaryFilled={(sectionTexts["collateral-summary"] ?? "").trim().length > 0}
                  onPreparePatientSwitch={prepareClinikoPatientSwitch}
                  onPatientLoadStart={() => {
                    clinikoPatientLoadLockRef.current += 1;
                  }}
                  onPatientLoadEnd={() => {
                    clinikoPatientLoadLockRef.current = Math.max(
                      0,
                      clinikoPatientLoadLockRef.current - 1
                    );
                    setClinikoPatientLoadGate((n) => n + 1);
                  }}
                  engine="adhd"
                  onDateSeenFromAppointment={(dateYmd) => {
                    touch();
                    setAssessmentDate(dateYmd);
                  }}
                />
              </section>
            ) : (
              <section id="cliniko-calendar" className="sr-only" aria-hidden />
            )}

            <section id="scribe">
              <TexlexSectionHeading className="mb-3">Scribe</TexlexSectionHeading>
              <TexlexScribe
                key={reportEpoch}
                sessionGenerating={sessionSectionsGenerating}
                onAppendToNotes={(text) => {
                  touch();
                  setRawNotes((prev) => {
                    const existing = prev.trim();
                    if (!existing) return text.trim();
                    return `${existing}\n\n--- Whisper transcript ---\n\n${text.trim()}`;
                  });
                }}
                onGenerateSessionSections={runSessionNarrativeFromTranscript}
              />
            </section>

            <TexlexReportImport
              engine="adhd"
              hasExistingContent={
                Object.values(sectionTexts).some((t) => t.trim().length > 0) ||
                formulation.trim().length > 0
              }
              onApply={applyImportedReport}
            />

            <section id="patient-details">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <TexlexSectionHeading>Client details</TexlexSectionHeading>
                <Button type="button" variant="outline" size="sm" onClick={fillClientDetailsFromNotes}>
                  Fill empty fields from notes
                </Button>
              </div>
              <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                <CardContent className={cn(TEXLEX_SECTION_CONTENT_CLASS, "space-y-3")}>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1">
                    <DetailField
                      label="Client name"
                      value={patientDetails.clientName}
                      onChange={(clientName) => {
                        touch();
                        setPatientDetails((prev) => ({ ...prev, clientName }));
                      }}
                    />
                    <SavedDraftsByName
                      engine="adhd"
                      clientName={patientDetails.clientName}
                      currentPatientId={cliniko?.patientId ?? null}
                      onResume={resumeDraftFromName}
                    />
                  </div>
                  <label className="block space-y-1 text-base">
                    <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">Date of birth</span>
                    <input
                      type="date"
                      className={INPUT_CLASS}
                      value={patientDetails.dob}
                      onChange={(e) => {
                        touch();
                        setPatientDetails((prev) => ({ ...prev, dob: e.target.value }));
                      }}
                    />
                  </label>
                  <DetailField
                    label="Pronouns"
                    value={patientDetails.pronouns}
                    onChange={(pronouns) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, pronouns }));
                    }}
                  />
                  <DetailField
                    label="Year level"
                    value={patientDetails.yearLevel}
                    onChange={(yearLevel) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, yearLevel }));
                    }}
                  />
                  <DetailField
                    label="School"
                    value={patientDetails.school}
                    onChange={(school) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, school }));
                    }}
                  />
                  <label className="block space-y-1 text-base">
                    <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">Report date</span>
                    <input
                      type="date"
                      className={INPUT_CLASS}
                      value={patientDetails.reportDate}
                      onChange={(e) => {
                        touch();
                        setPatientDetails((prev) => ({ ...prev, reportDate: e.target.value }));
                      }}
                    />
                  </label>
                  <label className="block space-y-1 text-base">
                    <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">Date of assessment (date seen)</span>
                    <input
                      type="date"
                      className={INPUT_CLASS}
                      value={assessmentDate}
                      onChange={(e) => {
                        touch();
                        setAssessmentDate(e.target.value);
                      }}
                    />
                  </label>
                  <DetailField
                    label="Parent 1"
                    value={patientDetails.parent1}
                    onChange={(parent1) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, parent1 }));
                    }}
                  />
                  <DetailField
                    label="Parent 1 email"
                    value={patientDetails.parentEmail}
                    placeholder="parent@email.com"
                    onChange={(parentEmail) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, parentEmail }));
                    }}
                  />
                  <DetailField
                    label="Parent 2"
                    value={patientDetails.parent2}
                    onChange={(parent2) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, parent2 }));
                    }}
                  />
                  <DetailField
                    label="Parent 2 email"
                    value={patientDetails.parent2Email}
                    placeholder="optional"
                    onChange={(parent2Email) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, parent2Email }));
                    }}
                  />
                  <div className="space-y-2 sm:col-span-2 lg:col-span-3">
                    <span className="block text-xs font-normal uppercase tracking-wide text-[#849aaf]">
                      Attending parents / informants
                    </span>
                    <div className="flex flex-wrap gap-4">
                      {(["mother", "father"] as AttendingParent[]).map((option) => {
                        const checked = attendingParents.includes(option);
                        return (
                          <label key={option} className="flex items-center gap-2 text-base">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                touch();
                                setAttendingParents((prev) =>
                                  checked
                                    ? prev.filter((p) => p !== option)
                                    : [...prev, option]
                                );
                              }}
                            />
                            {option === "mother" ? "Mother" : "Father"}
                          </label>
                        );
                      })}
                    </div>
                    {formatAttendingParentsPhrase(attendingParents, patientDetails.pronouns) ? (
                      <p className="text-sm text-muted-foreground">
                        Report phrasing: attended with{" "}
                        {formatAttendingParentsPhrase(attendingParents, patientDetails.pronouns)}
                      </p>
                    ) : null}
                  </div>
                  <div className="space-y-2 sm:col-span-2 lg:col-span-3">
                    <span className="block text-xs font-normal uppercase tracking-wide text-[#849aaf]">Assessment modality</span>
                    <div className="flex flex-wrap gap-4">
                      {(
                        [
                          { value: "in-clinic", label: "In-clinic" },
                          { value: "virtual", label: "Virtual (video)" },
                        ] as const
                      ).map((option) => (
                        <label key={option.value} className="flex items-center gap-2 text-base">
                          <input
                            type="radio"
                            name="assessment-modality"
                            checked={assessmentModality === option.value}
                            onChange={() => {
                              touch();
                              setAssessmentModality(option.value);
                            }}
                          />
                          {option.label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <DetailField
                    label="Referring practitioner"
                    value={patientDetails.referringPractitioner}
                    onChange={(referringPractitioner) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, referringPractitioner }));
                    }}
                  />
                  <DetailField
                    label="Referrer type"
                    value={patientDetails.referringPractitionerType}
                    onChange={(referringPractitionerType) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, referringPractitionerType }));
                    }}
                  />
                  <DetailField
                    label="Referrer email"
                    value={patientDetails.referringPractitionerEmail}
                    placeholder="referrer@clinic.com.au"
                    onChange={(referringPractitionerEmail) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, referringPractitionerEmail }));
                    }}
                  />
                  <DetailField
                    label="Assessor"
                    value={patientDetails.assessor}
                    onChange={(assessor) => {
                      touch();
                      setPatientDetails((prev) => ({ ...prev, assessor }));
                    }}
                  />
                </div>
                </CardContent>
              </Card>
            </section>

            <section id="raw-notes">
              <TexlexSectionHeading className="mb-3">Raw clinical notes</TexlexSectionHeading>
              <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                <CardContent className={TEXLEX_SECTION_CONTENT_CLASS}>
                  <Textarea
                    className={PROSE_FIELD_CLASS}
                    value={rawNotes}
                    onChange={(e) => {
                      touch();
                      setRawNotes(e.target.value);
                    }}
                    rows={5}
                    placeholder="Paste raw clinical notes for section generation and engine scraping."
                  />
                </CardContent>
              </Card>
            </section>

            <section id="presenting-concerns">
              <div className="mb-3 flex items-center justify-between gap-3">
                <TexlexSectionHeading>{PRESENTING_SECTION.label}</TexlexSectionHeading>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={bulkRunning || sectionGenerating[PRESENTING_SECTION.id]}
                  onClick={() => void generateSection(PRESENTING_SECTION.id, PRESENTING_SECTION.route)}
                >
                  {sectionGenerating[PRESENTING_SECTION.id] ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Generating
                    </>
                  ) : (
                    "Generate"
                  )}
                </Button>
              </div>
              <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                <CardContent className={TEXLEX_SECTION_CONTENT_CLASS}>
                  <ExpandingTextarea
                    follow={sectionGenerating[PRESENTING_SECTION.id]}
                    className={PROSE_FIELD_CLASS}
                    value={sectionTexts[PRESENTING_SECTION.id] ?? ""}
                    onChange={(e) => {
                      touch();
                      setSectionTexts((prev) => ({
                        ...prev,
                        [PRESENTING_SECTION.id]: e.target.value,
                      }));
                    }}
                    placeholder={
                      sectionGenerating[PRESENTING_SECTION.id]
                        ? "Generating…"
                        : "Generate this section, or type/edit clinical prose here."
                    }
                    rows={5}
                  />
                </CardContent>
              </Card>
            </section>

            <section id="background" className="space-y-3">
              <TexlexSectionHeading className="mb-1">Background</TexlexSectionHeading>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {BACKGROUND_SECTIONS.map((section) => (
                  <Card key={section.id} id={section.id} className={TEXLEX_SECTION_CONTAINER_CLASS}>
                    <CardContent className={cn(TEXLEX_SECTION_CONTENT_CLASS, "space-y-2")}>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-[#c5d4e4]">
                          {BACKGROUND_SUBLABELS[section.id]}
                        </h3>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8"
                          disabled={bulkRunning || sectionGenerating[section.id]}
                          onClick={() => void generateSection(section.id, section.route)}
                        >
                          {sectionGenerating[section.id] ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            "Generate"
                          )}
                        </Button>
                      </div>
                      <ExpandingTextarea
                        follow={sectionGenerating[section.id]}
                        className="min-h-[88px] text-[14px] leading-relaxed"
                        value={sectionTexts[section.id] ?? ""}
                        onChange={(e) => {
                          touch();
                          setSectionTexts((prev) => ({
                            ...prev,
                            [section.id]: e.target.value,
                          }));
                        }}
                        placeholder={sectionGenerating[section.id] ? "Generating…" : "Generate or edit…"}
                        rows={4}
                      />
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>

            <section id="collateral" className="space-y-3">
              <TexlexSectionHeading className="mb-1">Collateral</TexlexSectionHeading>
              <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                <CardContent className={cn(TEXLEX_SECTION_CONTENT_CLASS, "space-y-3")}>
                  <CollateralDocumentsUpload
                    collateralDocs={collateralDocs}
                    setCollateralDocs={setCollateralDocs}
                    touch={touch}
                    inputClass={INPUT_CLASS}
                    clinikoPatientId={cliniko?.patientId ?? null}
                    practiceSource={cliniko?.source}
                    engine="adhd"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[15px] font-semibold text-[#c5d4e4]">
                      {COLLATERAL_SUMMARY_SECTION.label}
                    </h3>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={bulkRunning || sectionGenerating[COLLATERAL_SUMMARY_SECTION.id]}
                      onClick={() =>
                        void generateSection(
                          COLLATERAL_SUMMARY_SECTION.id,
                          COLLATERAL_SUMMARY_SECTION.route
                        )
                      }
                    >
                      {sectionGenerating[COLLATERAL_SUMMARY_SECTION.id] ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Generating
                        </>
                      ) : (
                        "Generate"
                      )}
                    </Button>
                  </div>
                  <ExpandingTextarea
                    follow={sectionGenerating[COLLATERAL_SUMMARY_SECTION.id]}
                    className={PROSE_FIELD_CLASS}
                    value={sectionTexts[COLLATERAL_SUMMARY_SECTION.id] ?? ""}
                    onChange={(e) => {
                      touch();
                      setSectionTexts((prev) => ({
                        ...prev,
                        [COLLATERAL_SUMMARY_SECTION.id]: e.target.value,
                      }));
                    }}
                    placeholder={
                      sectionGenerating[COLLATERAL_SUMMARY_SECTION.id]
                        ? "Generating…"
                        : "Generate collateral summary, or type/edit here."
                    }
                    rows={4}
                  />
                </CardContent>
              </Card>
            </section>

            <section id="criteria">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div>
                  <p className="mb-1 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#9fc3f2]">
                    Diagnostic interview
                  </p>
                  <TexlexSectionHeading className="mb-0 [&_h2]:text-[36px] sm:[&_h2]:text-[42px]">
                    Young DIVA-5
                  </TexlexSectionHeading>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[16px] text-[#9eb2c6]">
                  <span>
                    IA{" "}
                    <span className="font-semibold text-[#f4f8fc]">
                      {pipeline.counts.inattentionMet}/{pipeline.counts.inattentionTotal}
                    </span>
                  </span>
                  <span>
                    HI{" "}
                    <span className="font-semibold text-[#f4f8fc]">
                      {pipeline.counts.hyperactivityMet}/{pipeline.counts.hyperactivityTotal}
                    </span>
                  </span>
                  <span>
                    Presentation{" "}
                    <span className="font-semibold text-[#f4f8fc]">
                      {pipeline.presentation.presentation ?? "Held open"}
                    </span>
                  </span>
                </div>
              </div>
              <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                <CardContent className={cn(TEXLEX_SECTION_CONTENT_CLASS, "space-y-6")}>
                  <div className="rounded-2xl border border-[#2c455f] bg-[#12263a]/70 p-4 sm:p-5">
                    <p className="mb-3 text-[14px] font-semibold uppercase tracking-[0.1em] text-[#849aaf]">
                      Interview outcome
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {(["positive", "negative", "not-administered"] as DivaState[]).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            touch();
                            setDivaState(opt);
                          }}
                          className={cn(
                            "rounded-xl border px-4 py-3.5 text-[17px] font-semibold transition-colors",
                            divaState === opt
                              ? "border-[#9fc3f2] bg-[#16324c] text-[#eaf1f8]"
                              : "border-[#2c455f] bg-[#0f1f30] text-[#b7c9db] hover:border-[#4a6a8a] hover:text-[#eaf1f8]"
                          )}
                        >
                          {opt === "positive"
                            ? "Positive"
                            : opt === "negative"
                              ? "Negative"
                              : "Not administered"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-8">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h4 className="text-[22px] font-semibold tracking-tight text-[#f4f8fc]">
                          Inattention
                        </h4>
                        <span className="text-[15px] text-[#849aaf]">
                          {pipeline.counts.inattentionMet} of {pipeline.counts.inattentionTotal} met
                        </span>
                      </div>
                      <div className="space-y-3">
                        {inattention.map((c) => (
                          <CriterionRow
                            key={c.code}
                            code={c.code}
                            domain={c.domain}
                            label={c.criterion}
                            state={criteriaStates[c.code] ?? "unset"}
                            onChange={(state) => setCriterion(c.code, state)}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h4 className="text-[22px] font-semibold tracking-tight text-[#f4f8fc]">
                          Hyperactivity / impulsivity
                        </h4>
                        <span className="text-[15px] text-[#849aaf]">
                          {pipeline.counts.hyperactivityMet} of {pipeline.counts.hyperactivityTotal}{" "}
                          met
                        </span>
                      </div>
                      <div className="space-y-3">
                        {hyperactivity.map((c) => (
                          <CriterionRow
                            key={c.code}
                            code={c.code}
                            domain={c.domain}
                            label={c.criterion}
                            state={criteriaStates[c.code] ?? "unset"}
                            onChange={(state) => setCriterion(c.code, state)}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-base">
                      <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">
                        Severity stated
                      </span>
                      <input
                        className={INPUT_CLASS}
                        value={severityStated}
                        onChange={(e) => {
                          touch();
                          setSeverityStated(e.target.value);
                        }}
                        placeholder="e.g. moderate"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-[14px] text-[#c5d4e4]">
                      <input
                        type="checkbox"
                        checked={asdActive}
                        onChange={(e) => {
                          touch();
                          setAsdActive(e.target.checked);
                        }}
                      />
                      ASD active (integrated formulation)
                    </label>
                    <label className="flex items-center gap-2 text-[14px] text-[#c5d4e4]">
                      <input
                        type="checkbox"
                        checked={mentalHealthGreenLight}
                        onChange={(e) => {
                          touch();
                          setMentalHealthGreenLight(e.target.checked);
                        }}
                      />
                      Mental health green light
                    </label>
                    <label className="flex items-center gap-2 text-[14px] text-[#c5d4e4]">
                      <input
                        type="checkbox"
                        checked={medicationWanted}
                        onChange={(e) => {
                          touch();
                          setMedicationWanted(e.target.checked);
                        }}
                      />
                      Medication wanted
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    <label className="block space-y-1 text-base">
                      <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">
                        Clinician framing
                      </span>
                      <Textarea
                        value={clinicianStatedFraming}
                        onChange={(e) => {
                          touch();
                          setClinicianStatedFraming(e.target.value);
                        }}
                        rows={2}
                      />
                    </label>
                    <label className="block space-y-1 text-base">
                      <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">
                        Mental health framing
                      </span>
                      <Textarea
                        value={mentalHealthFraming}
                        onChange={(e) => {
                          touch();
                          setMentalHealthFraming(e.target.value);
                        }}
                        rows={2}
                      />
                    </label>
                  </div>

                  <label className="block space-y-1 text-base">
                    <span className="text-xs font-normal uppercase tracking-wide text-[#849aaf]">
                      Recommendation shorthand
                    </span>
                    <input
                      className={INPUT_CLASS}
                      value={recommendationShorthand}
                      onChange={(e) => {
                        touch();
                        setRecommendationShorthand(e.target.value);
                      }}
                      placeholder="e.g. speech pathology, school support"
                    />
                    <span className="block text-[13px] text-[#849aaf]">
                      {parseRecommendationShorthand(recommendationShorthand).length
                        ? `Will expand to exactly ${parseRecommendationShorthand(recommendationShorthand).length} item(s). No extras added.`
                        : "Enter one item per comma or line. Expand produces that many recommendations only."}
                    </span>
                  </label>
                </CardContent>
              </Card>
            </section>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section id="clinical-formulation">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <TexlexSectionHeading>Formulation</TexlexSectionHeading>
                  <Button
                    size="sm"
                    disabled={bulkRunning || formulationGenerating}
                    onClick={() => void generateFormulation()}
                  >
                    {formulationGenerating ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Generating
                      </>
                    ) : (
                      "Generate"
                    )}
                  </Button>
                </div>
                <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                  <CardContent className={TEXLEX_SECTION_CONTENT_CLASS}>
                    <ExpandingTextarea
                      follow={formulationGenerating}
                      className={PROSE_FIELD_CLASS}
                      value={formulation}
                      onChange={(e) => {
                        touch();
                        setFormulation(e.target.value);
                      }}
                      placeholder={
                        formulationGenerating
                          ? "Generating…"
                          : "Generate the formulation, or type/edit clinical prose here."
                      }
                      rows={7}
                    />
                  </CardContent>
                </Card>
              </section>

              <section id="recommendations">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <TexlexSectionHeading>{RECOMMENDATIONS_SECTION.label}</TexlexSectionHeading>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={bulkRunning || sectionGenerating.recommendations}
                      onClick={() => generateRecommendationsFromShorthand()}
                    >
                      Expand
                    </Button>
                    <Button
                      size="sm"
                      disabled={bulkRunning || sectionGenerating.recommendations}
                      onClick={() => void generateRecommendationsFromNotes()}
                    >
                      {sectionGenerating.recommendations ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Generating
                        </>
                      ) : (
                        "Generate"
                      )}
                    </Button>
                  </div>
                </div>
                <Card className={TEXLEX_SECTION_CONTAINER_CLASS}>
                  <CardContent className={cn(TEXLEX_SECTION_CONTENT_CLASS, "space-y-2")}>
                    <ExpandingTextarea
                      follow={sectionGenerating.recommendations}
                      className={PROSE_FIELD_CLASS}
                      value={sectionTexts.recommendations ?? ""}
                      onChange={(e) => {
                        touch();
                        setSectionTexts((prev) => ({
                          ...prev,
                          recommendations: e.target.value,
                        }));
                      }}
                      placeholder={
                        sectionGenerating.recommendations
                          ? "Generating…"
                          : "Generate from raw notes, expand shorthand, or edit here."
                      }
                      rows={7}
                    />
                  </CardContent>
                </Card>
              </section>
            </div>

            <section id="finalize-review">
              <TexlexFinalizeReviewPanel
                runs={finalizeReviewRuns}
                reviewing={finalizeReviewing}
                error={finalizeReviewError}
                onRunReview={() => void runFinalizeReview()}
                onAccept={(id) => updateLatestFindingStatus(id, "accepted")}
                onReject={(id) => updateLatestFindingStatus(id, "rejected")}
                onApply={applyFinalizeFinding}
                sectionTextFor={(sectionId) =>
                  sectionId === "clinical-formulation"
                    ? formulation
                    : sectionId === "collateral"
                      ? (sectionTexts["collateral-summary"] ?? "")
                      : (sectionTexts[sectionId as SectionId] ?? "")
                }
                onLocate={(finding) => {
                  const el = document.getElementById(finding.sectionId);
                  if (!el) return false;
                  el.scrollIntoView({ behavior: "smooth", block: "center" });
                  return true;
                }}
                finalPdfUnlocked={finalPdfUnlocked}
              />
            </section>

            <div id="texlex-send" className="sr-only" aria-hidden />
          </div>
        </main>
      </div>

      <NewReportConfirmModal
        open={newReportModalOpen}
        clinikoSyncInProgress={workflowBusy || generationBusy}
        onCancel={() => setNewReportModalOpen(false)}
        onConfirm={handleConfirmNewReport}
        skipConfirmThisSession={skipNewReportConfirmSession}
        onSkipConfirmThisSessionChange={setSkipNewReportConfirmSession}
      />
      <TexlexPdfPreviewPane
        open={pdfPreviewOpen}
        busy={pdfBusyMode === "preview" || pdfBusyMode === "only" || pdfBusyMode === "save"}
        blobUrl={pdfPreviewUrl}
        error={pdfPreviewError}
        title={`${patientDetails.clientName.trim() || "Client"} · ADHD report`}
        onClose={closePdfPreview}
      />
      <TexlexSendDrawer
        key={reportEpoch}
        open={sendDrawerOpen}
        onClose={() => setSendDrawerOpen(false)}
        unlocked={finalPdfUnlocked}
        mergeFields={letterMergeFields}
        recipientBuckets={sendRecipientBuckets}
        buildReportPdfBase64={async () => {
          const pdf = await buildReportPdfBase64ForSend();
          setFinalPackageReady(true);
          return pdf;
        }}
        buildLetterPdfBase64={buildLetterPdfBase64ForSend}
        reportAttachLabel="Attach final ADHD report PDF"
        onScrollToFinalize={scrollToFinalizeReview}
        clientLabel={patientDetails.clientName}
        practiceLabel={practiceLabel(cliniko?.source)}
        practiceLinked={Boolean(cliniko?.patientId)}
        referringSpecialist={{
          name: patientDetails.referringPractitioner,
          role: patientDetails.referringPractitionerType,
          email: patientDetails.referringPractitionerEmail,
        }}
        savedSpecialist={referralContact}
        savedCorrespondence={correspondence}
        onRememberSend={(record) => {
          touch();
          setPatientDetails((current) => ({
            ...current,
            parentEmail: record.parentEmails[0] ?? "",
            parent2Email: record.parentEmails.slice(1).join(", "),
            referringPractitionerEmail: record.referrerEmail,
            ...(record.specialist?.id === "__referrer"
              ? {
                  referringPractitioner: record.specialist.name,
                  referringPractitionerType: record.specialist.role,
                  referringPractitionerEmail: record.specialist.email || record.referrerEmail,
                }
              : {}),
          }));
          setReferralContact(record.specialist);
          setCorrespondence(record.correspondence);
        }}
        onSaveReportToPractice={async (pdf) => {
          const patientId = cliniko?.patientId;
          const label = practiceLabel(cliniko?.source);
          if (!patientId) {
            return { ok: false, message: `No ${label} patient is linked, so the file was not saved there.` };
          }
          const uploadRes = await fetch(`${practiceApiBase(cliniko?.source)}/files`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              patientId,
              filename: pdf.filename,
              content: pdf.contentBase64,
              contentType: "application/pdf",
              encoding: "base64",
              description: "Texlex report sent to parents",
            }),
          });
          const body = (await uploadRes.json().catch(() => ({}))) as { success?: boolean; error?: string };
          if (!uploadRes.ok || body.success === false) {
            return { ok: false, message: body.error || `The email went out. ${label} did not take the file.` };
          }
          return { ok: true, message: `Saved to ${label}.` };
        }}
      />
    </div>
  );
}
