import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { localPasswordBypass } from "@/lib/auth/local-open";
import { isAdminAllowedPath, isAdminStaffEmail } from "@/lib/auth/staff-accounts";

function isPublicPath(pathname: string): boolean {
  if (pathname === "/login" || pathname.startsWith("/login/")) return true;
  if (pathname.startsWith("/auth/")) return true;
  // Vercel cron uses CRON_SECRET; do not require a user session.
  if (pathname.startsWith("/api/cron/")) return true;
  // Email unsubscribe links must remain reachable without login (signed token).
  if (pathname.startsWith("/api/follow-ups/unsubscribe")) return true;
  // Gmail Pub/Sub push (gated by TEXLEX_REFERRAL_INTAKE_LIVE inside the route).
  if (pathname === "/api/referral-intake/pubsub") return true;
  // Google redirects here after Allow; validated by OAuth state cookie, not session.
  if (pathname === "/api/referral-intake/oauth/callback") return true;
  return false;
}

export async function updateSession(request: NextRequest) {
  if (localPasswordBypass()) {
    const pathname = request.nextUrl.pathname;
    if (pathname === "/login" || pathname.startsWith("/login/")) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error("Supabase env vars missing for auth middleware");
    if (request.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Authentication is not configured" },
        { status: 500 }
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
        Object.entries(headers).forEach(([key, value]) =>
          supabaseResponse.headers.set(key, value)
        );
      },
    },
  });

  // Do not run code between createServerClient and getUser().
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const publicPath = isPublicPath(pathname);

  if (!user && !publicPath) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  // Recovery / change-password must stay reachable while a session exists.
  const allowAuthedLoginPath =
    pathname === "/login/update-password" ||
    pathname.startsWith("/login/update-password/");

  if (user && (pathname === "/login" || pathname.startsWith("/login/")) && !allowAuthedLoginPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Admin desk: Referral + Inbox only (no ASD / ADHD / Reports / Workspace).
  if (user && isAdminStaffEmail(user.email) && !isAdminAllowedPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Admin accounts can only use Referral and Inbox." },
        { status: 403 }
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/referral-inbox";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
