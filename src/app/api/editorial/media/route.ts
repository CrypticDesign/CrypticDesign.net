import { fileResponse } from "@/lib/creator-files";
import { mediaInfo } from "@/lib/editorial";
import { captureResponse, delivery } from "@/lib/editorial-server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const [article] = await delivery(null, query.get("slug") ?? "");
  const id = query.get("id") ?? "";
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  if (
    !article ||
    String(article.revision) !== query.get("revision") ||
    !article.sections.some((section) => section.media.some((m) => m.id === id))
  )
    return missing();
  if (!mediaInfo(id)?.library) return captureResponse(id);
  // The reader may open this story section. The database confirms the file is still cleared.
  const { data, error } = await createServiceRoleSupabaseClient().rpc("creator_library_media", { p_media: id });
  return error || !data ? missing() : fileResponse(data, request, false, true);
}
