import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/** Local `next dev` only. Production builds keep the password. */
export function localPasswordBypass(): boolean {
  return process.env.NODE_ENV === "development";
}

/** Vishal's existing staff account, used when local sign-in is skipped. */
export function localStaffUser(): User {
  return {
    id: "7e7c2b91-28ea-4224-8b3f-5b5ec460121c",
    aud: "authenticated",
    role: "authenticated",
    email: "vishal@azuremind.com.au",
    email_confirmed_at: "2026-01-01T00:00:00.000Z",
    phone: "",
    confirmed_at: "2026-01-01T00:00:00.000Z",
    last_sign_in_at: "2026-01-01T00:00:00.000Z",
    app_metadata: {},
    user_metadata: {},
    identities: [],
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    is_anonymous: false,
  };
}

export async function getRequestStaffUser(): Promise<User | null> {
  if (localPasswordBypass()) return localStaffUser();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}
