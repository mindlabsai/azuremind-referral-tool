import {
  parseReferralContact,
  readExtraReferralDoctors,
  type ReferralDoctor,
} from "@/lib/texlex-comms/letters";

/** Practice list of specialists, stored with report state so it is not only on this browser. */
export const REFERRAL_DIRECTORY_ID = "texlex:referral-directory";

function normaliseDoctors(value: unknown): ReferralDoctor[] {
  if (!Array.isArray(value)) return [];
  const doctors: ReferralDoctor[] = [];
  for (const row of value) {
    const doctor = parseReferralContact(row);
    if (!doctor || doctor.id === "__referrer") continue;
    if (doctors.some((item) => item.id === doctor.id)) continue;
    doctors.push(doctor);
  }
  return doctors;
}

async function readPlatformDoctors(): Promise<ReferralDoctor[] | null> {
  try {
    const res = await fetch(`/api/report-state?patientId=${encodeURIComponent(REFERRAL_DIRECTORY_ID)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { success?: boolean; state?: { doctors?: unknown } | null };
    if (!data.success) return null;
    return normaliseDoctors(data.state?.doctors);
  } catch {
    return null;
  }
}

async function writePlatformDoctors(doctors: ReferralDoctor[]): Promise<boolean> {
  try {
    const res = await fetch("/api/report-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patientId: REFERRAL_DIRECTORY_ID,
        state: { engine: "directory", doctors },
      }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success !== false;
  } catch {
    return false;
  }
}

function writeLocalDoctors(doctors: ReferralDoctor[]) {
  if (typeof window === "undefined") return;
  const extras = doctors.filter((doctor) => !doctor.id.startsWith("builtin-"));
  window.localStorage.setItem("texlex.referralDoctors.extra", JSON.stringify(extras));
}

/** Saved specialists. A first visit copies any doctors already stored on this browser. */
export async function loadReferralDirectory(): Promise<ReferralDoctor[]> {
  const remote = await readPlatformDoctors();
  const local = readExtraReferralDoctors();
  if (remote == null) return local;
  if (remote.length === 0 && local.length > 0) {
    writeLocalDoctors(local);
    await writePlatformDoctors(local);
    return local;
  }
  writeLocalDoctors(remote);
  return remote;
}

/** Add or update one specialist, including the email used to copy them. */
export async function upsertReferralDoctor(doctor: ReferralDoctor): Promise<ReferralDoctor[]> {
  const parsed = parseReferralContact(doctor);
  if (!parsed) return loadReferralDirectory();
  const current = (await readPlatformDoctors()) ?? readExtraReferralDoctors();
  const next = [...current.filter((row) => row.id !== parsed.id), parsed];
  writeLocalDoctors(next);
  await writePlatformDoctors(next);
  return next;
}
