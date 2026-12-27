import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "node:crypto";
import { operatorSessionCookieSettings } from "@/lib/account-administration-operator-origin";
import { authorizeEditorialRequest } from "@/lib/account-administration-operator-bff";
import { studioVideo, videoFolder } from "@/lib/video";
import { ASSETS, FILTERS, issues, libraryMedia, slugPattern, validDocument } from "@/lib/editorial";
import { creatorLibraryEnabled, fileResponse } from "@/lib/creator-files";
import { DECISIONS } from "@/lib/creator-library";
import { available, captureResponse, editorialEnabled, liveSnapshots } from "@/lib/editorial-server";
import { CHANNELS, SHAPES, postAddress, postChecks, shareOrigin, type Plan, type Shape } from "@/lib/social";
import { pageStatus, planCommand, plansView, postableReleases, postPicture, socialView } from "@/lib/social-server";
import { exportedStories, exportStory, protectedWords, removeStory } from "@/lib/story-export";
import { compareStores, copyMissing, mediaStoresOnline, mediaStoresReady, openMedia } from "@/lib/media-stores";
import { converterReady, removeVideo, startVideo, stopVideo, videoInbox, videoJob, videoRecords, waitingVideos } from "@/lib/video-prep";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const writes = ["save", "submit", "approve", "commit", "publish", "revise", "archive", "restore", "unpublish", "return", "decline"];
const respond = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
const invalid = () => respond({ error: "Invalid editorial request." }, 400);
const positive = (n: unknown) => Number.isInteger(n) && Number(n) > 0 && Number(n) <= 1000000;

async function handle(request: NextRequest) {
  if (!editorialEnabled()) return respond({ error: "Unavailable." }, 404);
  try {
    const auth = await authorizeEditorialRequest(request);
    if (!auth) return respond({ error: "Operator session required." }, 401);
    const client = createServiceRoleSupabaseClient();
    const actor = auth.principal.accountId;
    async function command(input: object) {
      const result = await client.rpc("editorial_command", {
        p_actor: actor,
        p_session: auth!.sessionId,
        p_request: input,
      });
      if (result.error || !result.data) throw Error("Service unavailable");
      return result.data;
    }
    async function library(input: object) {
      if (!creatorLibraryEnabled()) return { error: "Creator assets are unavailable.", code: 404 };
      const result = await client.rpc("creator_library_review", {
        p_actor: actor,
        p_session: auth!.sessionId,
        p_request: input,
      });
      if (result.error || !result.data) throw Error("Service unavailable");
      return result.data;
    }
    async function socialCommand(input: object) {
      const result = await client.rpc("editorial_social", {
        p_actor: actor,
        p_session: auth!.sessionId,
        p_request: input,
      });
      if (result.error || !result.data) throw Error("Service unavailable");
      return result.data;
    }
    /** Media tools need media permission on at least one property. */
    async function mediaAccess() {
      const access = await command({ action: "list" });
      if (access.error) return access;
      const allowed = Object.values(access.grants as Record<string, string[]>).some((c) => c.includes("media"));
      return allowed ? null : { error: "Media permission is required.", code: 403 };
    }
    const videos = async () => ({
      inbox: videoInbox(),
      converter: await converterReady(),
      storage: mediaStoresReady(),
      waiting: await waitingVideos(),
      job: videoJob(),
      videos: await videoRecords(),
    });
    /** Titles of published stories that show this video now. */
    async function storiesWith(media: string) {
      const titles: string[] = [];
      for (let page = 1; page <= 50; page++) {
        const listed = await command({ action: "list", page, filters: {} });
        if (listed.error) throw Error("Service unavailable");
        for (const item of listed.items) {
          if (!item.liveRevision) continue;
          const live = await command({ action: "get", id: item.id, revision: item.liveRevision });
          if (JSON.stringify(live.item?.document?.media ?? "").includes(media)) titles.push(item.title);
        }
        if (!listed.items.length || page * listed.items.length >= listed.total) break;
      }
      return titles;
    }
    async function planned(input: object) {
      const result = await client.rpc("editorial_social_plan", { p_actor: actor, p_session: auth!.sessionId, p_request: input });
      if (result.error || !result.data) throw Error("Service unavailable");
      return result.data;
    }
    /** Public items, saved links and prepared words, in one answer. */
    async function social(input: object, plan = false) {
      const changed = await (plan ? planned(input) : socialCommand(input));
      if (changed.error) return changed;
      const other = await (plan ? socialCommand({ action: "list" }) : planned({ action: "plans" }));
      if (other.error) return other;
      const [items, plans] = plan ? [other, changed] : [changed, other];
      return { ...socialView(items), ...plansView(plans) };
    }
    const creatorFile = async (media: string) => {
      const file = await client.rpc("creator_library_media", { p_media: media });
      return file.error ? null : file.data;
    };
    function response(data: Record<string, unknown>) {
      return auth!.applyCookies(
        respond({ ...data, actor, expiresAt: auth!.expiresAt }, Number(data.code) || 200),
      );
    }

    if (request.method === "GET") {
      const query = request.nextUrl.searchParams;
      const action = query.get("action") ?? "list";
      const id = query.get("id") ?? undefined;
      if (action === "asset_file" || (action === "media" && libraryMedia.test(id ?? ""))) {
        const media = id?.match(libraryMedia);
        const file = await library({
          action: "file",
          id: media ? media[2] : id,
          number: Number(media ? media[3] : query.get("number")),
        });
        if (file.error) return respond({ error: "Unavailable." }, 404);
        return fileResponse(file, request, query.has("download"));
      }
      if (action === "assets" || action === "asset") {
        const status = query.get("status") ?? "";
        const q = query.get("q") ?? "";
        const number = Number(query.get(action === "asset" ? "number" : "page") ?? "1");
        if (!positive(number) || q.length > 100 || (action === "asset" && !uuid.test(id ?? ""))) return invalid();
        if (status && !Object.hasOwn(DECISIONS.review.values, status)) return invalid();
        return response(
          await library(action === "asset" ? { action: "get", id, number } : { action: "list", status, q, page: number }),
        );
      }
      if (action === "exports") {
        const access = await command({ action: "list" });
        return response(access.error ? access : { stories: await exportedStories(), online: mediaStoresOnline() });
      }
      if (action === "media") {
        const access = await command({ action: "list" });
        if (!id || !Object.hasOwn(ASSETS, id) || !access.grants?.[ASSETS[id].property]?.includes("read"))
          return respond({ error: "Unavailable." }, 404);
        return captureResponse(id);
      }
      if (action === "video_file") {
        const access = await command({ action: "list" });
        const video = id?.match(studioVideo);
        const file = query.get("file") ?? "";
        const kind = file.match(/^(?:master|v[0-2]|poster|captions|transcript)\.(m3u8|mp4|webp|vtt|txt)$/)?.[1];
        if (access.error || !Object.values(access.grants as Record<string, string[]>).some((c) => c.includes("read")) || !video || !kind || !mediaStoresReady())
          return respond({ error: "Unavailable." }, 404);
        const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d+)$/);
        const part: [number, number] | undefined = range ? [Number(range[1]), Number(range[2])] : undefined;
        // Video is sent in the pieces the player asks for, never as one large file.
        if (kind === "mp4" && (!part || part[1] < part[0] || part[1] - part[0] > 32 * 1024 * 1024)) return respond({ error: "Unavailable." }, 416);
        const found = await openMedia(video[1] === "public" ? "public" : "private", videoFolder(video[2]) + "/" + file, part);
        if (!found) return respond({ error: "Unavailable." }, 404);
        const headers = new Headers({
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Type": { m3u8: "application/vnd.apple.mpegurl", mp4: "video/mp4", webp: "image/webp", vtt: "text/vtt; charset=utf-8", txt: "text/plain; charset=utf-8" }[kind]!,
        });
        const size = found.headers.get("content-range");
        if (size) headers.set("Content-Range", size);
        const next = (name: string) => "?" + new URLSearchParams({ action: "video_file", id: id!, file: name });
        const reply =
          kind === "m3u8"
            ? (await found.text()).replace(/^v[0-2]\.(?:m3u8|mp4)\r?$/gm, (name) => next(name.trim())).replace(/URI="(v[0-2]\.mp4)"/g, (_, name: string) => `URI="${next(name)}"`)
            : found.body;
        return new Response(reply, { status: found.status, headers });
      }
      if (action === "videos" || action === "stores") {
        const refused = await mediaAccess();
        return response(refused ?? (action === "videos" ? await videos() : { report: await compareStores() }));
      }
      if (action === "social") return response(await social({ action: "list" }));
      if (action === "social_picture") {
        const media = query.get("media") ?? "";
        const shape = query.get("shape") ?? "";
        if (!id || !uuid.test(id) || !Object.hasOwn(SHAPES, shape)) return invalid();
        const data = await planned({ action: "plans" });
        if (data.error || !plansView(data).pictures[id]?.some((item) => item.id === media)) return respond({ error: "Unavailable." }, 404);
        const picture = await postPicture(media, shape as Shape, creatorFile);
        if (!picture) return respond({ error: "Unavailable." }, 404);
        return new Response(new Uint8Array(picture), {
          headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
        });
      }
      if (action === "page") {
        const slug = query.get("slug") ?? "";
        if (slug.length > 80 || !slugPattern.test(slug)) return invalid();
        const access = await command({ action: "list" });
        return response(access.error ? access : { page: await pageStatus(slug) });
      }
      const page = Number(query.get("page") ?? "1");
      const revision = query.has("revision") ? Number(query.get("revision")) : undefined;
      if (
        !["list", "get", "history", "failures"].includes(action) ||
        !positive(page) ||
        (id && !uuid.test(id)) ||
        (action === "get" && !id) ||
        (revision !== undefined && !positive(revision))
      )
        return invalid();
      const filters = Object.fromEntries(
        FILTERS.filter((key) => query.get(key)).map((key) => [key, query.get(key)!]),
      );
      if (
        Object.values(filters).some((v) => v.length > 200) ||
        [filters.modified, filters.published].some((v) => v && !/^\d{4}-\d\d-\d\d$/.test(v))
      )
        return invalid();
      const result = await command({ action, id, page, revision, filters });
      if (action === "list" && result.grants) {
        const cookie = operatorSessionCookieSettings(process.env.NODE_ENV);
        const session = request.cookies.get(cookie.name)?.value;
        if (!session) return respond({ error: "Session unavailable." }, 401);
        result.recoveryKey = createHmac("sha256", session)
          .update("editorial-recovery-v1:" + actor)
          .digest("base64");
      }
      return response(result);
    }

    const length = Number(request.headers.get("content-length"));
    if (
      !Number.isInteger(length) ||
      length < 2 ||
      length > 480000 ||
      request.headers.has("transfer-encoding") ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return invalid();
    const raw = await request.json().catch(() => null);
    if (raw?.action === "decide") {
      const { action, id, number, field, was, value, reason, requestId } = raw;
      if (
        Object.keys(raw).length !== 8 ||
        ![id, requestId].every((v) => typeof v === "string" && uuid.test(v)) ||
        !positive(number) ||
        typeof field !== "string" ||
        !Object.hasOwn(DECISIONS, field) ||
        ![was, value].every((v) => typeof v === "string" && Object.hasOwn(DECISIONS[field as "rights"].values, v)) ||
        typeof reason !== "string" ||
        reason.length > 1000 ||
        (field === "review" ? /[\x00-\x09\x0b-\x1f]/ : /[\x00-\x1f]/).test(reason)
      )
        return invalid();
      return response(await library({ action, id, number, field, was, value, reason, requestId }));
    }
    if (["video_prepare", "video_stop", "video_remove", "stores_copy"].includes(raw?.action)) {
      const { action, requestId, id, file, title, description, credit, viewers } = raw;
      const line = (value: unknown, limit: number) =>
        typeof value === "string" && Boolean(value.trim()) && value.length <= limit && !/[<>\x00-\x1f]/.test(value.replace(/[\r\n]/g, ""));
      const keys: Record<string, number> = { video_prepare: 7, video_stop: 2, video_remove: 3, stores_copy: 2 };
      if (Object.keys(raw).length !== keys[action] || typeof requestId !== "string" || !uuid.test(requestId)) return invalid();
      const refused = await mediaAccess();
      if (refused) return response(refused);
      if (action === "stores_copy") return response({ copied: await copyMissing(), report: await compareStores() });
      let problem: string | null = null;
      if (action === "video_stop") stopVideo();
      else if (action === "video_remove") {
        if (typeof id !== "string" || !uuid.test(id)) return invalid();
        const used = await storiesWith(id);
        problem = used.length ? `Unpublish or change “${used[0]}” first. Readers can watch this video there.` : await removeVideo(id);
      } else {
        if (typeof file !== "string" || !["public", "members"].includes(viewers)) return invalid();
        if (!line(title, 200) || !line(description, 500) || !line(credit, 200)) problem = "Add a title, description and credit in plain text.";
        else problem = await startVideo({ file, title, description, credit, viewers });
      }
      return response(problem ? { code: 422, error: problem } : await videos());
    }
    if (raw?.action === "export" || raw?.action === "unexport") {
      const { action, id, slug, requestId } = raw;
      const named = action === "export" ? typeof id === "string" && uuid.test(id) : typeof slug === "string" && slugPattern.test(slug);
      if (Object.keys(raw).length !== 3 || !named || typeof requestId !== "string" || !uuid.test(requestId)) return invalid();
      const allowed = await socialCommand({ action, id, slug, requestId });
      if (allowed.error) return response(allowed);
      const problem = action === "unexport" ? await removeStory(allowed.slug) : await exportStory(allowed, creatorFile);
      return response(problem ? { code: 422, error: problem } : { stories: await exportedStories(), online: mediaStoresOnline() });
    }
    if (typeof raw?.action === "string" && raw.action.startsWith("plan_")) {
      const input = planCommand(raw, (value) => typeof value === "string" && uuid.test(value));
      if (!input) return invalid();
      if (raw.action === "plan_posted" || raw.action === "plan_approve") {
        const known = await planned({ action: "plans" });
        const plan: Plan | undefined = known.plans?.find((candidate: Plan) => candidate.id === raw.id);
        if (known.error || !plan) return response(known.error ? known : { code: 404, error: "This post is unavailable. Load posts again." });
        if (raw.action === "plan_posted") {
          const address = postAddress(plan.channel, raw.url);
          if (!address) return response({ code: 422, error: "Paste the link to the post itself, not to a profile or the home page." });
          return response(await social({ ...input, url: address }, true));
        }
        const item = socialView(await socialCommand({ action: "list" })).items.find((candidate) => candidate.id === (plan.itemId ?? plan.release));
        if (!item) return response({ code: 409, error: "The page behind this post is no longer public." });
        const stop = postChecks(plan, shareOrigin() + item.path, known.plans).find((check) => check.stop);
        if (stop) return response({ code: 422, error: stop.text });
        // Words written for members, insiders or creators must not leave through a post.
        if (plan.itemId) {
          const story = await command({ action: "get", id: plan.itemId, revision: item.revision ?? undefined });
          if (story.error || protectedWords(story.item.document, plan.parts.join("\n")))
            return response(story.error ? story : { code: 422, error: "Some of these words come from a protected section. Rewrite them before approving." });
        }
      }
      return response(await social(input, true));
    }
    if (raw?.action === "post" || raw?.action === "remove_post") {
      const { action, id, requestId, channel, url, release: slug } = raw;
      const story = typeof id === "string" && uuid.test(id);
      if (
        Object.keys(raw).some((k) => !["action", "id", "requestId", "channel", "url", "release"].includes(k)) ||
        typeof requestId !== "string" ||
        !uuid.test(requestId) ||
        (id !== undefined && !story)
      )
        return invalid();
      if (action === "remove_post") return story ? response(await social({ action, id, requestId })) : invalid();
      const release = slug === undefined ? undefined : postableReleases().find((r) => r.slug === slug);
      if (story === Boolean(release) || (slug !== undefined && !release) || !Object.hasOwn(CHANNELS, channel)) return invalid();
      const address = postAddress(channel, url);
      if (!address)
        return response({ code: 422, error: "Paste the link to the post itself, not to a profile or the home page." });
      return response(
        await social({
          action,
          requestId,
          channel,
          url: address,
          ...(release ? { release: release.slug, title: release.title, property: release.productSlug ?? null } : { id }),
        }),
      );
    }
    if (
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw) ||
      Object.keys(raw).some(
        (k) =>
          !["id", "version", "requestId", "action", "document", "reason", "revision", "confirmed"].includes(k),
      )
    )
      return invalid();
    const { id, action, version, requestId, reason, revision, confirmed } = raw;
    if (
      !writes.includes(action) ||
      typeof id !== "string" ||
      !uuid.test(id) ||
      typeof requestId !== "string" ||
      !uuid.test(requestId) ||
      !(version === 0 || positive(version)) ||
      typeof reason !== "string" ||
      // A note to a creator may have paragraphs. Internal reasons stay on one line.
      (["return", "decline"].includes(action) ? /[\x00-\x09\x0b-\x1f]/ : /[<>\x00-\x1f]/).test(reason) ||
      (confirmed !== undefined && typeof confirmed !== "boolean") ||
      (revision !== undefined && !positive(revision)) ||
      (action !== "save" && "document" in raw)
    )
      return invalid();

    let validationError: string | undefined;
    if (action === "save" && !validDocument(raw.document))
      validationError = "Check the title, unique slug, formatting, references and media access.";
    if (["submit", "approve", "commit", "publish"].includes(action)) {
      const current = await command({ action: "get", id });
      if (current.error) return response(current);
      const doc = current.item?.document;
      if (!validDocument(doc)) validationError = "Invalid document. Revise the content.";
      else {
        validationError = issues(doc)[0];
        for (const asset of doc.media)
          if (!(await available(asset.id)))
            validationError = "Media unavailable. Replace " + (ASSETS[asset.id]?.label ?? asset.alt) + ".";
        for (const slug of doc.relatedContent)
          if (!(await liveSnapshots(null, slug)).length)
            validationError = "Related content must reference an active article.";
      }
    }
    return response(await command({ ...raw, validationError }));
  } catch {
    return respond({ error: "Editorial service unavailable. Refresh before retrying." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
