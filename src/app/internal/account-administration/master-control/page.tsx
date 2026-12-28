import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  OPERATOR_CSRF_REQUEST_TOKEN_HEADER,
  validOperatorCsrfToken,
} from "@/lib/account-administration-operator-origin";
import OperatorSiteHeader from "@/components/OperatorSiteHeader";
import { creatorStudioEnabled } from "@/lib/creator-studio";
import { editorialEnabled } from "@/lib/editorial-server";
import Workspace from "./Workspace";
import SignIn from "./SignIn";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Master Control",
  robots: { index: false, follow: false, nocache: true },
};
export default async function MasterControl() {
  const h = await headers();
  const token = h.get(OPERATOR_CSRF_REQUEST_TOKEN_HEADER);
  if (!editorialEnabled() || h.get("x-cry-operator-surface") !== "1" || !validOperatorCsrfToken(token))
    notFound();
  // Middleware has verified this host. The reader site is the same port on localhost.
  const siteOrigin = "http://localhost:" + (h.get("host")?.split(":")[1] ?? "80");
  return (
    <div data-section-accent="blue">
      <OperatorSiteHeader siteOrigin={siteOrigin} />
      <Workspace siteOrigin={siteOrigin} creatorStudio={creatorStudioEnabled()} online={process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("https:") === true} csrfToken={token} login={<SignIn csrfToken={token} />} />
    </div>
  );
}
