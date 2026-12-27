import { NextRequest } from "next/server";
import { creatorLibraryEnabled, savePart, startUpload } from "@/lib/creator-files";
import { PART_SIZE } from "@/lib/creator-library";
import { creatorRequest, reply, uuid } from "@/lib/creator-request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!creatorLibraryEnabled()) return reply({ error: "Not found." }, 404);
  try {
    const creator = await creatorRequest(request);
    if (creator instanceof Response) return creator;
    const upload = request.nextUrl.searchParams.get("upload") ?? "";
    if (request.nextUrl.searchParams.has("size")) {
      if (!uuid.test(upload) || upload !== upload.toLowerCase()) return reply({ error: "Invalid upload." }, 400);
      const started = await startUpload(creator.actor, upload, Number(request.nextUrl.searchParams.get("size")));
      return creator.result(started ?? { code: 422, error: "This upload can’t start. Wait a moment, then choose the file again." });
    }
    const part = Number(request.nextUrl.searchParams.get("part") ?? "-1");
    const size = Number(request.headers.get("content-length"));
    if (
      !uuid.test(upload) ||
      upload !== upload.toLowerCase() ||
      !Number.isInteger(part) ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > PART_SIZE ||
      request.headers.has("transfer-encoding") ||
      request.headers.get("content-type") !== "application/octet-stream"
    )
      return reply({ error: "Invalid upload." }, 400);
    const saved = await savePart(creator.actor, upload, part, new Uint8Array(await request.arrayBuffer()));
    return creator.result(saved ? { saved: true } : { code: 422, error: "This upload can’t continue. Choose the file again." });
  } catch {
    return reply({ error: "File storage is unavailable. Please try again." }, 503);
  }
}
