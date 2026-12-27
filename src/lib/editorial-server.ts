import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import { headers, cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { memberAuthAvailableForHeaders } from "./member-auth-environment";
import { membershipSandboxPreferred } from "./membership-store";
import { supabaseConfigured } from "./supabase/server";
import { findAdmittedMember } from "./supabase/member-admission";
import { createServiceRoleSupabaseClient } from "./supabase/service";
import { creatorStudioEnabled } from "./creator-studio";
import { operatorBffConfigured } from "./account-administration-operator-bff";
import { videoAvailable } from "./video-prep";
import {
  ASSETS,
  mediaInfo,
  BENEFITS,
  REVIEW_BENEFIT,
  hasEditorialGrant,
  permittedAudiences,
  project,
  publishable,
  slugPattern,
  type Document,
} from "./editorial";

// The operator boundary is still local-only. Never point local commands at a hosted project.
export function editorialEnabled() {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.EDITORIAL_LOCAL_ENABLED !== "true" ||
    !operatorBffConfigured()
  )
    return false;
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
    return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

const captures: Record<string, string> = {
  "sin-pulse-v10": "SIN_IMG_Halcyon-ShieldPulse_v10.jpg",
  "sin-pulse-video-v10": "SIN_VID_Halcyon-ShieldPulse_v10.webm",
};
function assetPath(id: string) {
  const src = ASSETS[id]?.src;
  if (src) return path.join(process.cwd(), "public", src);
  const root = process.env.EDITORIAL_CAPTURE_DIR;
  if (!root || !path.isAbsolute(root) || !Object.hasOwn(captures, id)) throw Error("Capture unavailable");
  return path.join(root, captures[id]);
}
export async function available(id: string) {
  // The database holds back a story until every creator asset in it is approved and cleared.
  if (mediaInfo(id)?.library) return true;
  if (mediaInfo(id)?.viewers) return videoAvailable(id);
  try {
    const f = await stat(assetPath(id));
    return f.isFile() && f.size > 0 && f.size <= 10 * 1024 * 1024;
  } catch {
    return false;
  }
}

export async function captureResponse(id: string) {
  if (!Object.hasOwn(captures, id) || !(await available(id))) return new Response(null, { status: 404 });
  const body = await readFile(assetPath(id));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": ASSETS[id].kind === "video" ? "video/webm" : "image/jpeg",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Robots-Tag": "noindex, noarchive",
    },
  });
}

type Snapshot = { id: string; document: Document; revision: number; publishedAt: string };
const uncached: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
export async function liveSnapshots(destination: string | null, slug: string | null): Promise<Snapshot[]> {
  if (!editorialEnabled() || (slug !== null && (slug.length > 80 || !slugPattern.test(slug)))) return [];
  const { data, error } = await createServiceRoleSupabaseClient(uncached).rpc("editorial_delivery", {
    p_destination: destination,
    p_slug: slug,
  });
  if (error || !Array.isArray(data)) return [];
  return data.filter(
    (s) =>
      s?.publishedAt &&
      s.revision > 0 &&
      publishable(s.document) &&
      (destination ? s.document.destinations.includes(destination) : s.document.slug === slug),
  );
}

const anonymous = { authenticated: false, allowed: ["public"], actor: null, canSubmit: false };

export async function editorialViewer(client?: SupabaseClient) {
  try {
    if (!memberAuthAvailableForHeaders(await headers()) || membershipSandboxPreferred() || !supabaseConfigured())
      return anonymous;
    const store = await cookies();
    const auth = client ?? createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { fetch: uncached },
        cookies: { getAll: () => store.getAll(), setAll: () => {} },
      },
    );
    const {
      data: { user },
      error,
    } = await auth.auth.getUser();
    if (error || !user) return anonymous;
    const { memberId, error: profileError } = await findAdmittedMember(auth, user.id);
    if (profileError || !memberId) return anonymous;
    const result = await auth
      .from("entitlement_grants")
      .select(
        "id,member_id,resource,action,source,source_id,effective_at,expires_at,revoked_at,revocation_reason,created_at",
      )
      .eq("member_id", memberId)
      .eq("action", "read")
      .in("resource", [...Object.values(BENEFITS), REVIEW_BENEFIT]);
    if (result.error) return anonymous;
    const grants = (result.data ?? []).map((g) => ({
      id: g.id,
      memberId: g.member_id,
      resource: g.resource,
      action: g.action,
      source: g.source,
      sourceId: g.source_id,
      effectiveAt: g.effective_at,
      expiresAt: g.expires_at,
      revokedAt: g.revoked_at,
      revocationReason: g.revocation_reason,
      createdAt: g.created_at,
    }));
    const at = new Date().toISOString();
    const allowed = permittedAudiences(memberId, grants, at);
    return { authenticated: true, allowed, actor: user.id,
      canSubmit: allowed.includes("creator") && hasEditorialGrant(memberId, grants, at, REVIEW_BENEFIT) };
  } catch {
    return anonymous;
  }
}

const viewer = cache(() => editorialViewer());

/** Account of the signed-in member, or null. */
export async function viewerAccount() {
  return (await viewer()).actor;
}

export async function creatorStudioAccess(): Promise<"off" | "signed-out" | "none" | "granted"> {
  if (!creatorStudioEnabled()) return "off";
  const { authenticated, allowed } = await viewer();
  if (!authenticated) return "signed-out";
  return allowed.includes("creator") ? "granted" : "none";
}

export async function hasCreatorAccess() {
  return (await creatorStudioAccess()) === "granted";
}

export const delivery = cache(async (destination: string | null, slug: string | null) => {
  if (!editorialEnabled()) return [];
  const request = await headers();
  const host = request.get("host");
  if (
    !/^localhost:\d+$/.test(host ?? "") ||
    (request.has("x-forwarded-host") && request.get("x-forwarded-host") !== host)
  )
    return [];
  try {
    const audience = await viewer();
    if (destination === "myhome" && !audience.authenticated) return [];
    const rows = await liveSnapshots(destination, slug);
    return rows
      .filter((s) => audience.authenticated || s.document.destinations.some((id) => id !== "myhome"))
      .map(({ document: d, revision, publishedAt }) => ({
        ...project(d, audience.allowed),
        revision,
        publishedAt,
        seoTitle: d.seoTitle,
        seoDescription: d.seoDescription,
        socialTitle: d.socialTitle,
        socialDescription: d.socialDescription,
      }));
  } catch {
    return [];
  }
});
