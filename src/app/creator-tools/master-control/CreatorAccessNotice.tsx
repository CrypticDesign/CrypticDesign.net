import Link from "next/link";
import s from "./creator-workspace.module.css";

/** Shown to signed-in members without creator access. Tier access is undecided, so it offers no upgrade. */
export default function CreatorAccessNotice() {
  return (
    <main className="shell page-stack">
      <header>
        <div className="signal-rail" />
        <h1 className={"section-title " + s.heading}>Creator Studio</h1>
        <p className={s.intro}>
          Creator Studio is a private workspace for writing Singularis stories, previewing them for each audience and
          submitting them for studio review.
        </p>
      </header>
      <section className={s.panel} aria-labelledby="creator-access-heading">
        <h2 id="creator-access-heading" className={s.subheading}>Your account doesn’t include Creator Studio</h2>
        <p>You’re signed in, but this page needs creator access. The rest of your account works as usual.</p>
        <p>If you had access before, it may have ended. Any stories you already submitted are still with the studio.</p>
        <div className={s.bar}>
          <Link href="/" className="button home-primary-cta">Back to My Home</Link>
          <Link href="/creator-tools" className="button">About Creator Tools</Link>
        </div>
      </section>
    </main>
  );
}
