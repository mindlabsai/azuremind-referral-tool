"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  BUILTIN_REFERRAL_DOCTORS,
  LETTER_KIND_OPTIONS,
  buildLetterBody,
  buildLetterEmailHtml,
  buildLetterRegardingLine,
  buildLetterSubject,
  letterDocumentSubtitle,
  letterDocumentTitle,
  parseRecipientList,
  referralDoctorById,
  type LetterKind,
  type LetterMergeFields,
  type RecipientBuckets,
  type ReferralDoctor,
} from "@/lib/texlex-comms/letters";
import { loadReferralDirectory, upsertReferralDoctor } from "@/lib/texlex-comms/referral-directory";
import { createClient } from "@/lib/supabase/client";
import { TEXLEX_SECTION_CONTENT_CLASS } from "../constants/texlexSectionSurface";
import { downloadBlob } from "../pdf/utils";

type PdfAttachment = { filename: string; contentBase64: string };

const REFERRER_ID = "__referrer";
const CC_COUNT = 5;

export type MailChoice = "parent" | "specialist" | "referrer" | "teacher" | "other";

export const MAIL_CHOICES: Array<{ id: MailChoice; label: string }> = [
  { id: "parent", label: "Parent" },
  { id: "specialist", label: "Specialist" },
  { id: "referrer", label: "Referrer" },
  { id: "teacher", label: "Teacher" },
  { id: "other", label: "Other" },
];

export type CorrespondenceRecord = {
  to: Partial<Record<MailChoice, string>>;
  copies: Partial<Record<MailChoice, string[]>>;
};

export function parseCorrespondence(value: unknown): CorrespondenceRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as CorrespondenceRecord;
  return {
    to: row.to && typeof row.to === "object" ? row.to : {},
    copies: row.copies && typeof row.copies === "object" ? row.copies : {},
  };
}

function blankCopies(): string[] {
  return Array.from({ length: CC_COUNT }, () => "");
}

function padCopies(value: string[] | undefined): string[] {
  const next = blankCopies();
  (value ?? []).slice(0, CC_COUNT).forEach((email, index) => {
    next[index] = email;
  });
  return next;
}

export type SendRememberRecord = {
  parentEmails: string[];
  specialist: ReferralDoctor | null;
  referrerEmail: string;
  correspondence: CorrespondenceRecord;
};

type Props = {
  unlocked: boolean;
  mergeFields: LetterMergeFields;
  recipientBuckets: RecipientBuckets;
  buildReportPdfBase64: () => Promise<PdfAttachment>;
  buildLetterPdfBase64: (args: { kind: LetterKind; body: string }) => Promise<PdfAttachment>;
  reportAttachLabel?: string;
  onScrollToFinalize?: () => void;
  embedded?: boolean;
  initialLetterKind?: LetterKind;
  /** Who referred this client. Offered as the specialist to copy. */
  referringSpecialist?: { name: string; role: string; email: string } | null;
  /** Specialist last saved on this report. */
  savedSpecialist?: ReferralDoctor | null;
  /** Addresses and the five copy fields for each recipient. */
  savedCorrespondence?: CorrespondenceRecord | null;
  /** Write the emails and specialist back onto the report. */
  onRememberSend?: (record: SendRememberRecord) => void;
  /** Upload the report file to Cliniko or Halaxy. */
  onSaveReportToPractice?: (pdf: PdfAttachment) => Promise<{ ok: boolean; message: string }>;
  practiceLabel?: string;
  practiceLinked?: boolean;
};

const FIELD =
  "h-11 w-full rounded-lg border border-[#D5E0E0] bg-white px-3 text-[15px] text-[#075E63] outline-none focus:border-[#0E9F98]";

function doctorEmail(doctor: ReferralDoctor | undefined): string {
  return doctor?.email?.trim() ?? "";
}

/** Referring practitioners use a stand-in id. Store them by name so the address comes back. */
function storedDoctorId(doctor: ReferralDoctor): string {
  if (doctor.id && doctor.id !== REFERRER_ID) return doctor.id;
  const slug = doctor.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug ? `doctor-${slug}` : "";
}

export function TexlexSendPanel({
  unlocked,
  mergeFields,
  recipientBuckets,
  buildReportPdfBase64,
  buildLetterPdfBase64,
  onScrollToFinalize,
  embedded = false,
  initialLetterKind = "parent-cover",
  referringSpecialist = null,
  savedSpecialist = null,
  savedCorrespondence = null,
  onRememberSend,
  onSaveReportToPractice,
  practiceLabel = "Cliniko",
  practiceLinked = false,
}: Props) {
  const [mailChoice, setMailChoice] = useState<MailChoice>("parent");
  const [toByChoice, setToByChoice] = useState<Record<MailChoice, string>>(() => ({
    parent: savedCorrespondence?.to?.parent || recipientBuckets.parentEmails[0] || "",
    specialist: savedCorrespondence?.to?.specialist || savedSpecialist?.email || "",
    referrer: savedCorrespondence?.to?.referrer || referringSpecialist?.email || "",
    teacher: savedCorrespondence?.to?.teacher || "",
    other: savedCorrespondence?.to?.other || "",
  }));
  const [copiesByChoice, setCopiesByChoice] = useState<Record<MailChoice, string[]>>(() => {
    const parentCopies = padCopies(savedCorrespondence?.copies?.parent);
    if (!savedCorrespondence?.copies?.parent && recipientBuckets.parentEmails[1]) {
      parentCopies[0] = recipientBuckets.parentEmails[1];
    }
    return {
      parent: parentCopies,
      specialist: padCopies(savedCorrespondence?.copies?.specialist),
      referrer: padCopies(savedCorrespondence?.copies?.referrer),
      teacher: padCopies(savedCorrespondence?.copies?.teacher),
      other: padCopies(savedCorrespondence?.copies?.other),
    };
  });
  const [addressesTouched, setAddressesTouched] = useState(false);
  const [directory, setDirectory] = useState<ReferralDoctor[]>([]);
  const [specialistId, setSpecialistId] = useState(savedSpecialist?.id || REFERRER_ID);
  const [specialistEmail, setSpecialistEmail] = useState(savedSpecialist?.email ?? "");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newClinic, setNewClinic] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [letterKind, setLetterKind] = useState<LetterKind>(initialLetterKind);
  const [subject, setSubject] = useState(() => buildLetterSubject(initialLetterKind, mergeFields));
  const [letterBody, setLetterBody] = useState(() => buildLetterBody(initialLetterKind, mergeFields));
  const [sending, setSending] = useState(false);
  const [previewingLetter, setPreviewingLetter] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadReferralDirectory().then((doctors) => {
      if (!cancelled) setDirectory(doctors);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (addressesTouched) return;
    const referrerName = referringSpecialist?.name?.trim().toLowerCase() ?? "";
    const savedReferrer = directory.find(
      (doctor) => referrerName && doctor.name.trim().toLowerCase() === referrerName && doctor.email?.trim()
    );
    setToByChoice((current) => ({
      ...current,
      parent: recipientBuckets.parentEmails[0] || current.parent,
      referrer: referringSpecialist?.email?.trim() || savedReferrer?.email || current.referrer,
      specialist: savedSpecialist?.email?.trim() || current.specialist,
    }));
  }, [
    addressesTouched,
    directory,
    recipientBuckets.parentEmails,
    referringSpecialist?.email,
    referringSpecialist?.name,
    savedSpecialist?.email,
  ]);

  const referrerOption = useMemo<ReferralDoctor | null>(() => {
    const name = referringSpecialist?.name?.trim() ?? "";
    const email = referringSpecialist?.email?.trim() ?? "";
    if (!name && !email) return null;
    const saved = directory.find(
      (doctor) => doctor.name.trim().toLowerCase() === name.toLowerCase() && doctor.email?.trim()
    );
    return {
      id: REFERRER_ID,
      name: name || saved?.name || "Referring practitioner",
      role: referringSpecialist?.role?.trim() || saved?.role || "",
      clinic: saved?.clinic ?? "",
      email: email || saved?.email || "",
    };
  }, [directory, referringSpecialist]);

  const roster = useMemo(() => {
    const savedById = new Map(directory.map((doctor) => [doctor.id, doctor]));
    const builtins = BUILTIN_REFERRAL_DOCTORS.map((doctor) => ({
      ...doctor,
      email: "",
      ...savedById.get(doctor.id),
      id: doctor.id,
      name: savedById.get(doctor.id)?.name || doctor.name,
    }));
    const builtinIds = new Set(BUILTIN_REFERRAL_DOCTORS.map((doctor) => doctor.id));
    const extras = directory.filter((doctor) => !builtinIds.has(doctor.id) && doctor.id !== savedSpecialist?.id);
    const saved =
      savedSpecialist && savedSpecialist.id !== REFERRER_ID && !builtinIds.has(savedSpecialist.id)
        ? [savedSpecialist]
        : [];
    return [...(referrerOption ? [referrerOption] : []), ...builtins, ...extras, ...saved].map((doctor) =>
      savedSpecialist?.id === doctor.id && !doctor.email && savedSpecialist.email
        ? { ...doctor, email: savedSpecialist.email }
        : doctor
    );
  }, [directory, referrerOption, savedSpecialist]);

  const selected = roster.find((doctor) => doctor.id === specialistId) ?? roster[0] ?? null;
  const selectedId = selected?.id ?? "";
  const selectedSavedEmail = doctorEmail(selected);
  const appliedDoctorId = useRef("");

  useEffect(() => {
    if (!selectedId) return;
    if (appliedDoctorId.current !== selectedId) {
      appliedDoctorId.current = selectedId;
      setSpecialistEmail(selectedSavedEmail);
      if (selectedSavedEmail) {
        setToByChoice((current) => ({ ...current, specialist: selectedSavedEmail }));
      }
      return;
    }
    setSpecialistEmail((current) => (current.trim() ? current : selectedSavedEmail));
    if (selectedSavedEmail) {
      setToByChoice((current) => ({
        ...current,
        specialist: current.specialist.trim() || selectedSavedEmail,
      }));
    }
  }, [selectedId, selectedSavedEmail]);

  const activeDoctor = useMemo<ReferralDoctor | null>(() => {
    if (!selected) return null;
    return { ...selected, email: specialistEmail.trim() };
  }, [selected, specialistEmail]);

  const letterUsesSpecialist = (kind: LetterKind) => kind === "dr-muru-referral" || kind === "enclosed-report";

  const writeLetter = (kind: LetterKind, doctor: ReferralDoctor | null = activeDoctor) => {
    const forLetter = letterUsesSpecialist(kind) ? (doctor ?? referralDoctorById("", directory)) : undefined;
    setSubject(buildLetterSubject(kind, mergeFields));
    setLetterBody(buildLetterBody(kind, mergeFields, forLetter));
  };

  useEffect(() => {
    const forLetter = activeDoctor ?? referralDoctorById("", directory);
    setSubject(buildLetterSubject(letterKind, mergeFields));
    setLetterBody(
      buildLetterBody(letterKind, mergeFields, letterKind === "dr-muru-referral" || letterKind === "enclosed-report" ? forLetter : undefined)
    );
    // The letter follows the client and the chosen specialist. Body edits stay until one of those changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    letterKind,
    activeDoctor?.id,
    activeDoctor?.name,
    mergeFields.clientName,
    mergeFields.dob,
    mergeFields.reportDate,
    mergeFields.diagnosticConclusionLabel,
    mergeFields.severityLine,
    mergeFields.parent1,
    mergeFields.parent2,
    mergeFields.referringPractitioner,
  ]);

  const parentEmails = useMemo(
    () => parseRecipientList([toByChoice.parent, copiesByChoice.parent[0] ?? ""].filter(Boolean).join(", ")),
    [copiesByChoice.parent, toByChoice.parent]
  );
  const correspondence = useMemo<CorrespondenceRecord>(
    () => ({
      to: { ...toByChoice, specialist: specialistEmail },
      copies: copiesByChoice,
    }),
    [copiesByChoice, specialistEmail, toByChoice]
  );

  const remember = (specialist = activeDoctor) => {
    onRememberSend?.({
      parentEmails,
      referrerEmail: parseRecipientList(toByChoice.referrer)[0] ?? "",
      correspondence,
      specialist: specialist
        ? { ...specialist, email: parseRecipientList(specialist.email ?? "")[0] ?? specialist.email?.trim() ?? "" }
        : null,
    });
  };

  const rememberSpecialistEmail = async () => {
    if (!activeDoctor) return;
    const email = parseRecipientList(specialistEmail)[0] ?? "";
    const next = { ...activeDoctor, email };
    remember(next);
    if (!email) return;
    const id = storedDoctorId(next);
    if (!id) return;
    const saved = await upsertReferralDoctor({ ...next, id });
    setDirectory(saved);
  };

  const downloadLetterPdf = async () => {
    setPreviewingLetter(true);
    setError(null);
    try {
      const letter = await buildLetterPdfBase64({ kind: letterKind, body: letterBody });
      const binary = atob(letter.contentBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      downloadBlob(new Blob([bytes], { type: "application/pdf" }), letter.filename);
      setStatus(`Downloaded ${letter.filename}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the letter");
    } finally {
      setPreviewingLetter(false);
    }
  };

  const handleSend = async () => {
    const chosen = parseRecipientList(mailChoice === "specialist" ? specialistEmail : toByChoice[mailChoice]);
    const parentList = parseRecipientList(
      [toByChoice.parent, ...recipientBuckets.parentEmails, copiesByChoice.parent[0] ?? ""].join(", ")
    );
    const toList = chosen.length ? chosen : mailChoice === "parent" ? parentList : [];
    const ccList = parseRecipientList([...copiesByChoice[mailChoice], ...parentList].join(", ")).filter(
      (email) => !toList.includes(email)
    );
    if (!toList.length) {
      setError(
        mailChoice === "parent"
          ? "Add the parent email."
          : `Add the ${MAIL_CHOICES.find((item) => item.id === mailChoice)?.label.toLowerCase()} email. The parent addresses stay on the copy line.`
      );
      return;
    }
    setSending(true);
    setError(null);
    setStatus(null);
    const specialistAddress = parseRecipientList(specialistEmail)[0] ?? "";
    const specialist = activeDoctor ? { ...activeDoctor, email: specialistAddress } : null;
    remember(specialist);
    if (specialist && specialistAddress) {
      const id = storedDoctorId(specialist);
      if (id) void upsertReferralDoctor({ ...specialist, id }).then(setDirectory);
    }
    let reportPdf: PdfAttachment;
    try {
      reportPdf = await buildReportPdfBase64();
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message} The letter was not sent.`
          : "Could not build the report file, so the letter was not sent."
      );
      setSending(false);
      return;
    }
    const lines: string[] = [];
    const docTitle = letterDocumentTitle(letterKind);
    const docSubtitle = letterDocumentSubtitle(letterKind, mergeFields.pathway ?? "asd");
    const regarding = buildLetterRegardingLine(mergeFields);
    const payload = {
      purpose: "correspondence" as const,
      to: toList,
      ...(ccList.length ? { cc: ccList } : {}),
      subject,
      html: buildLetterEmailHtml(letterKind, letterBody, mergeFields),
      text: `${docTitle}\n${docSubtitle}\n\n${regarding}\n\n${letterBody}\n\nThe assessment report is attached.\n\nKind Regards,\n${mergeFields.assessor || "Vishal Maharaj"}\nAzure Mind`,
      replyTo: "admin@azuremind.com.au",
      attachments: [
        {
          filename: reportPdf.filename,
          contentBase64: reportPdf.contentBase64,
          contentType: "application/pdf",
        },
      ],
    };
    const postLetter = () =>
      fetch("/api/send-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
    try {
      let res = await postLetter();
      if (res.status === 401) {
        const refreshed = await createClient().auth.refreshSession();
        if (refreshed.data.session) res = await postLetter();
      }
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (res.status === 401) {
        throw new Error("Sign in again, then send this letter.");
      }
      if (!res.ok || !data.success) throw new Error(data.error || "Send failed");
      lines.push(
        ccList.length
          ? `Letter sent to ${toList.join(", ")} with the report attached. Copied ${ccList.join(", ")}.`
          : `Letter sent to ${toList.join(", ")} with the report attached.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Send failed");
      setSending(false);
      return;
    }
    if (practiceLinked && onSaveReportToPractice) {
      try {
        const saved = await onSaveReportToPractice(reportPdf);
        lines.push(saved.message);
        if (!saved.ok) setError(saved.message);
      } catch (e) {
        const message = e instanceof Error ? e.message : `${practiceLabel} did not take the file.`;
        lines.push(`Letter sent. ${message}`);
        setError(`Letter sent. ${message}`);
      }
    } else if (!practiceLinked) {
      lines.push(`No ${practiceLabel} patient is linked, so the file was not saved there.`);
    }
    if (lines.length) setStatus(lines.join(" "));
    setSending(false);
  };

  const body = (
    <div className={cn("space-y-6", !embedded && TEXLEX_SECTION_CONTENT_CLASS)}>
      <p className="text-[15px] leading-relaxed text-[#3d4a4a]">
        The letter is the email, and the report PDF is attached.
        {practiceLinked ? ` The same file is saved to ${practiceLabel}.` : ""}
      </p>

      {!unlocked ? (
        <div className="rounded-lg border border-amber-300/80 bg-amber-50 px-4 py-3 text-[15px] text-amber-950">
          Review still has required items. The letter can still be sent.{" "}
          {onScrollToFinalize ? (
            <button type="button" className="font-semibold underline" onClick={onScrollToFinalize}>
              Open Review
            </button>
          ) : null}
        </div>
      ) : null}

      <section className="space-y-3">
        <h3 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#5A6B6C]">Who this letter is to</h3>
        <div className="flex flex-wrap gap-2">
          {MAIL_CHOICES.map((choice) => (
            <button
              key={choice.id}
              type="button"
              className={cn(
                "rounded-lg border px-3 py-2 text-[14px] font-semibold",
                mailChoice === choice.id
                  ? "border-[#0E9F98] bg-[#E8F6F5] text-[#075E63]"
                  : "border-[#D5E0E0] bg-white text-[#5A6B6C]"
              )}
              onClick={() => {
                const kind: LetterKind =
                  choice.id === "parent"
                    ? "parent-cover"
                    : choice.id === "referrer"
                      ? "referrer-update"
                      : choice.id === "specialist"
                        ? "enclosed-report"
                        : "custom";
                setMailChoice(choice.id);
                setLetterKind(kind);
                writeLetter(kind);
              }}
            >
              {choice.label}
            </button>
          ))}
        </div>
        {mailChoice === "specialist" ? (
          <div className="space-y-2">
            <select
              className={FIELD}
              value={adding ? "add" : selected?.id ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "add") {
                  setAdding(true);
                  return;
                }
                setAdding(false);
                setSpecialistId(value);
              }}
            >
              {roster.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.name}
                  {doctor.role ? ` · ${doctor.role}` : ""}
                </option>
              ))}
              <option value="add">Add a specialist…</option>
            </select>
            {adding ? (
              <form
                className="grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = newName.trim();
                  const email = parseRecipientList(newEmail)[0] ?? "";
                  if (!name) return;
                  const doctor: ReferralDoctor = {
                    id: `specialist-${Date.now()}`,
                    name: /^dr\.?\s+/i.test(name) ? name : `Dr ${name}`,
                    role: newRole.trim(),
                    clinic: newClinic.trim(),
                    email,
                  };
                  void upsertReferralDoctor(doctor).then((saved) => {
                    setDirectory(saved);
                    setSpecialistId(doctor.id);
                    setAdding(false);
                    setNewName("");
                    setNewRole("");
                    setNewClinic("");
                    setNewEmail("");
                    setSpecialistEmail(email);
                    setToByChoice((current) => ({ ...current, specialist: email }));
                    remember(doctor);
                  });
                }}
              >
                <input required  value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Name" className={FIELD} />
                <input  value={newRole} onChange={(event) => setNewRole(event.target.value)} placeholder="Role" className={FIELD} />
                <input  value={newClinic} onChange={(event) => setNewClinic(event.target.value)} placeholder="Clinic" className={FIELD} />
                <input  value={newEmail} onChange={(event) => setNewEmail(event.target.value)} placeholder="Email" className={FIELD} />
                <button type="submit"  className="h-11 rounded-lg bg-[#075E63] text-[15px] font-semibold text-white">
                  Save specialist
                </button>
              </form>
            ) : null}
          </div>
        ) : null}
        <label className="block space-y-1">
          <span className="text-[13px] font-semibold text-[#5A6B6C]">To</span>
          <input
            type="email"
            className={FIELD}
            placeholder="Email"
            value={mailChoice === "specialist" ? specialistEmail : toByChoice[mailChoice]}
            onChange={(event) => {
              const value = event.target.value;
              setAddressesTouched(true);
              setToByChoice((current) => ({ ...current, [mailChoice]: value }));
              if (mailChoice === "specialist") setSpecialistEmail(value);
            }}
            onBlur={() => {
              if (mailChoice === "specialist") void rememberSpecialistEmail();
              else remember();
            }}
          />
        </label>
        <div className="space-y-2">
          <span className="text-[13px] font-semibold text-[#5A6B6C]">Copy</span>
          {copiesByChoice[mailChoice].map((email, index) => (
            <input
              key={`${mailChoice}-cc-${index}`}
              type="email"
              className={FIELD}
              placeholder={`Copy ${index + 1}`}
              value={email}
              onChange={(event) => {
                const value = event.target.value;
                setAddressesTouched(true);
                setCopiesByChoice((current) => {
                  const next = padCopies(current[mailChoice]);
                  next[index] = value;
                  return { ...current, [mailChoice]: next };
                });
              }}
              onBlur={() => remember()}
            />
          ))}
        </div>
        <p className="text-[13px] text-[#5A6B6C]">Five copy fields for this letter. Addresses are saved with this client.</p>
      </section>

      <section className="space-y-3 rounded-lg border border-[#D5E0E0] px-4 py-3">
        <h3 className="text-[15px] font-semibold text-[#075E63]">Letter</h3>
        <div className="space-y-3">
          <select
            className={FIELD}
            value={letterKind}
            onChange={(event) => {
              const kind = event.target.value as LetterKind;
              setLetterKind(kind);
              writeLetter(kind);
            }}
          >
            {LETTER_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <label className="block space-y-1 text-sm">
            <span className="text-[13px] text-[#5A6B6C]">Subject</span>
            <input  className={FIELD} value={subject} onChange={(event) => setSubject(event.target.value)} />
          </label>
          <Textarea
            rows={10}
            className="rounded-lg text-sm leading-relaxed"
            value={letterBody}
            onChange={(event) => setLetterBody(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="ghost"  onClick={() => writeLetter(letterKind)}>
              Reset letter
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={previewingLetter || sending} onClick={() => void downloadLetterPdf()}>
              {previewingLetter ? "Preparing…" : "Download letter"}
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <Button
          type="button"
          className="h-12 w-full rounded-lg bg-[#0E9F98] text-[16px] font-bold text-white hover:bg-[#075E63]"
          disabled={sending}
          onClick={() => void handleSend()}
        >
          {sending ? "Sending…" : "Send letter"}
        </Button>
      </section>

      {status ? (
        <p className="text-[15px] font-semibold text-emerald-700" role="status">
          {status}
        </p>
      ) : null}
      {error ? (
        <p className="text-[15px] text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );

  if (embedded) return <div id="texlex-send">{body}</div>;
  return (
    <section id="texlex-send" className="sr-only" aria-hidden>
      {body}
    </section>
  );
}
