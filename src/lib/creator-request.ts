import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { creatorStudioEnabled } from "./creator-studio";
import { editorialViewer } from "./editorial-server";
import { createRequestSupabaseClient, supabaseConfigured } from "./supabase/server";
import { createServiceRoleSupabaseClient } from "./supabase/service";

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const reply = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });

function sameOrigin(request: NextRequest) {
  const host = request.headers.get("host");
  const forwarded = request.headers.get("x-forwarded-host");
  if (!host || (forwarded && forwarded !== host)) return false;
  const protocol = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
  return request.headers.get("origin") === protocol + "://" + host;
}

/** Shared boundary for every Creator Studio request. A Response means the request was refused. */
export async function creatorRequest(request: NextRequest) {
  if (!creatorStudioEnabled()) return reply({ error: "Not found." }, 404);
  const denied = () => reply({ error: "Creator access is required. Sign in again to check your access." }, 403);
  if (!supabaseConfigured() || (request.method === "POST" && !sameOrigin(request))) return denied();
  const { client, applyCookies } = createRequestSupabaseClient(request);
  const viewer = await editorialViewer(client);
  const actor = viewer.actor;
  if (!actor || !viewer.allowed.includes("creator")) return applyCookies(denied());
  const { data, error } = await client.auth.getClaims();
  const session = data?.claims.session_id;
  if (error || data?.claims.sub !== actor || typeof session !== "string" || !uuid.test(session)) return applyCookies(denied());

  const service = createServiceRoleSupabaseClient();
  const key = (purpose: string) =>
    createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!)
      .update(["creator-editorial-v1", purpose, actor, session].join(":"))
      .digest("base64url");
  const binding = key("workspace");
  const sent = request.headers.get("x-creator-workspace");
  // A new login in another tab must never save the previous member's writing.
  if ((request.method === "POST" || sent !== null) && sent !== binding) return applyCookies(denied());

  return {
    actor,
    canSubmit: viewer.canSubmit,
    binding,
    recoveryKey: Buffer.from(key("recovery"), "base64url").toString("base64"),
    applyCookies,
    result: (value: Record<string, unknown>) => applyCookies(reply(value, Number(value.code) || 200)),
    async command(name: "editorial_creator_command" | "creator_library_command", input: object) {
      const { data, error } = await service.rpc(name, { p_actor: actor, p_request: input });
      if (error || !data) throw Error("Service unavailable");
      return data;
    },
  };
}

/** Bounded JSON only, so a request can’t exhaust memory before it is checked. */
export async function jsonBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  const size = Number(request.headers.get("content-length"));
  if (
    !Number.isInteger(size) ||
    size < 2 ||
    size > 480000 ||
    request.headers.has("transfer-encoding") ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return null;
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? body : null;
}
