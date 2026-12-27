import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { creatorRequest, jsonBody, reply, uuid } from "@/lib/creator-request";
import { issues, validCreatorDraft } from "@/lib/editorial";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const statuses = ["draft","submitted","changes","published","declined","open","reviews"];

async function handle(request: NextRequest) {
  const invalid = () => reply({error:"Invalid draft request."},400);
  try {
    const creator = await creatorRequest(request);
    if (creator instanceof Response) return creator;
    const {result} = creator;
    const command = (input:object) => creator.command("editorial_creator_command",input);
    if (request.method === "GET") {
      const query = request.nextUrl.searchParams;
      const id = query.get("id");
      if(id !== null) {
        if(!uuid.test(id)) return invalid();
        return result(await command({action:"get",id}));
      }
      const page = Number(query.get("page") ?? "1");
      if(!Number.isInteger(page) || page < 1 || page > 1000000) return invalid();
      const status = query.get("status") ?? "";
      const q = query.get("q")?.trim() ?? "";
      if((status && !statuses.includes(status)) || q.length > 100) return invalid();
      const list = await command({action:"list",page,status,q});
      if(list.error) return result(list);
      return result({...list, binding:creator.binding, canSubmit:creator.canSubmit, recoveryKey:creator.recoveryKey});
    }

    const body = await jsonBody(request);
    if(!body || Object.keys(body).some(k => !["action","document","id","version"].includes(k))) return invalid();
    const {action,id} = body;
    const version = Number(body.version);
    if (typeof body.version !== "number") return invalid();
    if (!Number.isSafeInteger(version) || version < 0 || version > 1000000 ||
        (version === 0 ? id !== undefined : typeof id !== "string" || !uuid.test(id))) return invalid();

    if(action === "save") {
      if(!validCreatorDraft(body.document)) return result({code:422,error:"Check your draft fields, plain text and links."});
      return result(await command({action,id: id ?? randomUUID(),version,document:body.document}));
    }
    if(action !== "submit" || !version || "document" in body) return invalid();
    if(!creator.canSubmit) return result({code:403,error:"Your current access allows private drafts only."});
    // Validate the saved copy. The transaction locks and compares this version again.
    const current = await command({action:"get",id});
    if(current.error) return result(current);
    if(current.item?.version !== version) return result({code:409,error:"Reopen this draft to review the latest changes."});
    const doc = current.item.document;
    if(!validCreatorDraft(doc)) return result({code:422,error:"Revise this draft before submission."});
    const issue = issues(doc,"proposal")[0];
    if(issue) return result({code:422,error:issue});
    return result(await command({action,id,version}));
  } catch {
    return reply({error:"Draft storage is unavailable. Please try again."},503);
  }
}

export const GET = handle;
export const POST = handle;
