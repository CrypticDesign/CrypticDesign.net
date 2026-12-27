import type { Metadata } from "next";
import Link from "next/link";
import { hasCreatorAccess } from "@/lib/editorial-server";

export const metadata: Metadata = {
  title: "Creator Tools",
  description: "Ways to contribute to Cryptic Design releases and productions.",
  alternates: { canonical: "/creator-tools" },
};

const PATHWAYS = [
  {
    title: "Collaboration",
    body: "Work with the studio on Singularis, Visual Studies, audio releases, and platform experiments - review-based and rights-first.",
  },
  {
    title: "Publishing pathways",
    body: "Approved collaborators can contribute to Cryptic Design releases. Every contribution is reviewed for ownership, permission, and where it may appear.",
  },
  {
    title: "Tooling previews",
    body: "Creator-facing tools and workflows are in development. Overviews will appear here before operational access opens.",
  },
] as const;

export default async function CreatorToolsPage() {
  if (await hasCreatorAccess()) {
    return (
      <main className="shell page-stack" data-section-accent="cyan">
        <header>
          <div className="signal-rail" />
          <h1 className="display-title">Creator Tools</h1>
        </header>
        <section className="panel grid gap-4 p-6 sm:p-10">
          <span className="eyebrow">Creator access</span>
          <h2 className="section-title">Creator Studio</h2>
          <p className="muted">Write Singularis stories, preview each audience’s view and return to your private drafts.</p>
          <Link href="/creator-tools/master-control" prefetch={false} className="button home-primary-cta w-fit">Open Creator Studio</Link>
        </section>
      </main>
    );
  }
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold text-white">Creator Tools</h1>
        <p className="max-w-2xl text-muted-foreground">
          The maker and collaborator side of CrypticDesign.net. Tell us who you
          are and what you want to make. Applications are reviewed individually;
          this preview saves requests in your browser and does not send an email.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        {PATHWAYS.map((pathway) => (
          <div
            key={pathway.title}
            className="flex flex-col gap-2 rounded-card border border-border bg-surface p-5"
          >
            <h2 className="font-medium text-foreground">{pathway.title}</h2>
            <p className="text-sm text-muted-foreground">{pathway.body}</p>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-3 rounded-card border border-border bg-surface p-6 sm:p-8">
        <h2 className="text-xl font-semibold text-white">Request access</h2>
        <p className="max-w-xl text-sm text-muted-foreground">
          Creators and collaborators can request access now. This preview saves
          requests in this browser; no collaboration or publishing begins
          automatically.
        </p>
        <Link
          href="/creator-tools/request"
          className="w-fit rounded-control bg-accent-cyan px-5 py-2.5 text-sm font-medium text-black transition-opacity hover:opacity-90"
        >
          Start an access request
        </Link>
      </section>
    </main>
  );
}
