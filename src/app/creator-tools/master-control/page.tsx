import type { Metadata } from "next";
import { notFound } from "next/navigation";
import MyHomeNavigation from "@/components/MyHomeNavigation";
import { creatorLibraryEnabled } from "@/lib/creator-files";
import { creatorStudioAccess } from "@/lib/editorial-server";
import { masterControlHref } from "@/lib/master-control-access";
import CreatorAccessNotice from "./CreatorAccessNotice";
import CreatorWorkspace from "./CreatorWorkspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Creator Studio",
  robots: { index:false, follow:false, noarchive:true },
  alternates: { canonical:null },
};

export default async function CreatorStudioPage() {
  const access = await creatorStudioAccess();
  // Drafts are requested separately so they stay out of page HTML and the router cache.
  if (access !== "granted" && access !== "none") notFound();
  const masterControl = await masterControlHref();
  return (
    <div data-section-accent="blue">
      {access === "granted" ? (
        <CreatorWorkspace masterControl={masterControl} library={creatorLibraryEnabled()} />
      ) : (
        <>
          <MyHomeNavigation masterControl={masterControl} />
          <CreatorAccessNotice />
        </>
      )}
    </div>
  );
}
