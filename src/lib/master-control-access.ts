import "server-only";

import { headers } from "next/headers";
import { LOCAL_OPERATOR_HOSTNAME } from "./account-administration-operator-origin";
import { createSupabaseOperatorSessionAuthorizationDependencies } from "./account-administration-operator-session-supabase";
import { editorialEnabled, viewerAccount } from "./editorial-server";
import { MASTER_CONTROL_PATH } from "./site-navigation";

/**
 * Address of Master Control for a signed-in, active operator on the reader site, otherwise null.
 * It only decides whether a link is shown. Master Control keeps its own address, second sign-in
 * and session checks, and does not run in production.
 */
export async function masterControlHref(): Promise<string | null> {
  if (!editorialEnabled()) return null;
  const request = await headers();
  const host = request.get("host") ?? "";
  const port = host.match(/^localhost:(\d+)$/)?.[1];
  if (!port || (request.has("x-forwarded-host") && request.get("x-forwarded-host") !== host)) return null;
  try {
    const accountId = await viewerAccount();
    if (!accountId) return null;
    const operator = await createSupabaseOperatorSessionAuthorizationDependencies().loadOperator(accountId);
    return operator?.status === "active" && operator.capabilities.includes("account:inspect")
      ? `http://${LOCAL_OPERATOR_HOSTNAME}:${port}${MASTER_CONTROL_PATH}`
      : null;
  } catch {
    return null;
  }
}
