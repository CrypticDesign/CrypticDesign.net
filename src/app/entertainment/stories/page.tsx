import type { Metadata } from "next";
import { StoryGrid } from "@/components/StudioStories";
import { siteStories } from "@/lib/site-stories";
import { socialMetadata } from "@/lib/social-metadata";

const description = "Read dev logs, development diaries, and stories from the worlds Cryptic Design is building.";

export const metadata: Metadata = {
  title: "Stories",
  description,
  alternates: { canonical: "/entertainment/stories" },
  ...socialMetadata({ title: "Stories | Cryptic Design", description, url: "/entertainment/stories", image: "/share/entertainment.png" }),
};

export default async function StoriesPage() {
  const stories = await siteStories();
  return (
    <main className="shell page-stack !gap-6 py-10" data-section-accent="cyan">
      <header>
        <div className="signal-rail" />
        <span className="kicker">From the studio</span>
        <h1 className="display-title mt-3">Stories</h1>
        <p className="mt-3 max-w-3xl text-lg leading-relaxed text-[var(--muted)]">Dev logs and diaries from the worlds we&apos;re building, newest first.</p>
      </header>
      {stories.length ? <StoryGrid stories={stories} /> : <p>No stories are available right now. Check back soon.</p>}
    </main>
  );
}
