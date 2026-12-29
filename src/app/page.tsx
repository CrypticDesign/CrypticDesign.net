import type { Metadata } from "next";
import MyHomeNavigation from "@/components/MyHomeNavigation";
import MyHomeDashboard from "@/components/MyHomeDashboard";
import StudioStories from "@/components/StudioStories";
import EditorialPlacement from "@/components/EditorialPlacement";
import PublicHome from "@/components/PublicHome";
import { accountAdmissionMode } from "@/lib/account-admission";
import { getInitialAccountAuthenticated } from "@/lib/server-account-state";
import { hasCreatorAccess } from "@/lib/editorial-server";
import { creatorStudioEnabled } from "@/lib/creator-studio";
import { masterControlHref } from "@/lib/master-control-access";
import { socialMetadata } from "@/lib/social-metadata";

export async function generateMetadata(): Promise<Metadata> {
  const authenticated = await getInitialAccountAuthenticated();
  const title = authenticated ? "My Home" : "Cryptic Design";
  const description = authenticated
    ? "Your private Cryptic Design dashboard for Character identity, saved Library items, activity, progress, and what to do next."
    : "Explore Cryptic Design: original entertainment, creative technology, professional design practice, research, and a connected platform ecosystem.";
  return {
    title,
    description,
    alternates: { canonical: "/" },
    ...socialMetadata({ title, description, url: "/", image: "/share/home.png" }),
  };
}

export default async function HomePage() {
  const authenticated = await getInitialAccountAuthenticated();
  const masterControl = authenticated ? await masterControlHref() : null;
  // My Home shows section navigation only to people who have another page in it.
  const sections = authenticated && (masterControl || await hasCreatorAccess());
  return authenticated
    ? <>{sections && <MyHomeNavigation creatorStudio={creatorStudioEnabled()} masterControl={masterControl} />}<MyHomeDashboard initialAuthenticated creatorAccess={await hasCreatorAccess()} /><div className="shell py-8"><StudioStories /></div><EditorialPlacement destination="myhome"/></>
    : <PublicHome accountAdmissionMode={accountAdmissionMode()} />;
}
