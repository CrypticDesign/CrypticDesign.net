import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { creatorLibraryEnabled, fileResponse, finishUpload } from "@/lib/creator-files";
import { validDetails, validName, validSummary } from "@/lib/creator-library";
import { creatorRequest, jsonBody, reply, uuid } from "@/lib/creator-request";
import { libraryMedia } from "@/lib/editorial";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fields: Record<string, string[]> = {
  save_project: ["id", "version", "name", "summary", "archived"],
  save_collection: ["id", "version", "name", "summary", "archived", "assets"],
  story_project: ["id", "project"],
  add_asset: ["upload", "parts", "fileName", "details", "project", "parent"],
  add_version: ["id", "version", "upload", "parts", "fileName"],
  save_asset: ["id", "version", "project", "details"],
  submit_asset: ["id", "version"],
};
const privateFile = (file: Response) => new NextResponse(file.body, { status: file.status, headers: file.headers });
const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const optionalId = (value: unknown) => value === undefined || value === null || isId(value);

async function handle(request: NextRequest) {
  if (!creatorLibraryEnabled()) return reply({ error: "Not found." }, 404);
  const invalid = () => reply({ error: "Invalid library request." }, 400);
  try {
    const creator = await creatorRequest(request);
    if (creator instanceof Response) return creator;
    const { result } = creator;
    const command = (input: object) => creator.command("creator_library_command", input);

    if (request.method === "GET") {
      const query = request.nextUrl.searchParams;
      const media = query.get("media")?.match(libraryMedia);
      const id = media ? media[2] : query.get("id");
      const number = Number(media ? media[3] : (query.get("number") ?? "0"));
      if (query.has("media") || query.has("number")) {
        if (!isId(id) || !Number.isInteger(number) || number < 1 || number > 1000000) return invalid();
        const file = await command({ action: "file", id, number });
        return file.error ? result(file) : creator.applyCookies(privateFile(await fileResponse(file, request, query.has("download"), true)));
      }
      if (id !== null) return isId(id) ? result(await command({ action: "asset", id })) : invalid();
      return result({ ...(await command({ action: "list" })), binding: creator.binding, canSubmit: creator.canSubmit });
    }

    const body = await jsonBody(request);
    const action = body?.action;
    if (!body || typeof action !== "string" || !Object.hasOwn(fields, action)) return invalid();
    if (Object.keys(body).some((key) => key !== "action" && !fields[action].includes(key))) return invalid();
    const creating = action === "add_asset" || body.version === 0;
    if (action === "add_asset" ? "id" in body : body.version === 0 ? body.id !== undefined || !action.startsWith("save_") || action === "save_asset" : !isId(body.id))
      return invalid();
    if (fields[action].includes("version") && (!Number.isSafeInteger(body.version) || Number(body.version) < 0)) return invalid();
    if (!optionalId(body.project) || !optionalId(body.parent)) return invalid();
    if (action === "save_project" || action === "save_collection") {
      if (!validName(body.name)) return result({ code: 422, error: "Add a name of up to 120 characters, in plain text." });
      if (!validSummary(body.summary)) return result({ code: 422, error: "Use plain text of up to 1,200 characters for the summary." });
      if (typeof body.archived !== "boolean") return invalid();
    }
    if (
      action === "save_collection" &&
      (!Array.isArray(body.assets) || body.assets.length > 200 || new Set(body.assets).size !== body.assets.length || !body.assets.every(isId))
    )
      return invalid();
    if ((action === "add_asset" || action === "save_asset") && !validDetails(body.details))
      return result({ code: 422, error: "Check the details. Use plain text within each limit." });
    if (action === "submit_asset" && !creator.canSubmit)
      return result({ code: 403, error: "Your current access allows private work only." });

    const { upload, parts, fileName, ...input } = body;
    if (upload !== undefined || action === "add_asset") {
      if (!isId(upload) || typeof fileName !== "string" || fileName.length > 300 || !Number.isInteger(parts)) return invalid();
      const finished = await finishUpload(creator.actor, upload.toLowerCase(), Number(parts), fileName);
      if ("error" in finished) return result({ code: 422, error: finished.error });
      Object.assign(input, { file: finished.file, kind: finished.kind });
    }
    return result(await command({ ...input, id: creating ? randomUUID() : body.id }));
  } catch {
    return reply({ error: "Your library is unavailable. Please try again." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
