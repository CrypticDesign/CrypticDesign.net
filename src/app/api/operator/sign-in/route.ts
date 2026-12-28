import { NextRequest, NextResponse } from "next/server";
import { authorizeLocalOperatorBrowserRequest, operatorCsrfCookieSettings } from "@/lib/account-administration-operator-origin";
import { editorialEnabled } from "@/lib/editorial-server";
import { createRequestSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0", "X-Robots-Tag": "noindex, nofollow, noarchive" } });

/**
 * The password step for Master Control on the studio computer. The public site's human check can't run at this
 * address, so the server signs in with its own key. It still needs the right password, an approved operator
 * and, before any session starts, a fresh authenticator code.
 */
export async function POST(request: NextRequest) {
  const size = Number(request.headers.get("content-length"));
  if (
    !editorialEnabled() ||
    !authorizeLocalOperatorBrowserRequest({
      host: request.headers.get("host"),
      forwardedHost: request.headers.get("x-forwarded-host"),
      pathname: request.nextUrl.pathname,
      method: request.method,
      origin: request.headers.get("origin"),
      fetchSite: request.headers.get("sec-fetch-site"),
      fetchMode: request.headers.get("sec-fetch-mode"),
      operatorRequestHeader: request.headers.get("x-cry-operator-request"),
      csrfHeader: request.headers.get("x-cry-operator-csrf"),
      expectedCsrfToken: request.cookies.get(operatorCsrfCookieSettings("development").name)?.value ?? null,
      environment: "development",
    }) ||
    request.headers.has("transfer-encoding") ||
    !(size > 0 && size <= 2000)
  )
    return reply({ error: "Not found" }, 404);
  const denied = () => reply({ error: "Sign-in failed" }, 401);
  try {
    const { email, password } = (await request.json()) as Record<string, unknown>;
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) return denied();
    const entry = createServiceRoleSupabaseClient();
    const { data, error } = await entry.auth.signInWithPassword({ email, password });
    if (error || !data.session) return denied();
    // A member who isn't an operator gets the same answer as a wrong password, and no session.
    const operator = await createServiceRoleSupabaseClient().from("operator_principals").select("status").eq("account_id", data.user.id).maybeSingle();
    if (operator.error || operator.data?.status !== "active") {
      await entry.auth.signOut({ scope: "local" });
      return denied();
    }
    const auth = createRequestSupabaseClient(request);
    const kept = await auth.client.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    return kept.error ? denied() : auth.applyCookies(reply({ signedIn: true }));
  } catch {
    return denied();
  }
}
