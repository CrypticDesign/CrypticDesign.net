"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import AccountSectionHero from "@/components/AccountSectionHero";
import MyHomeNavigation from "@/components/MyHomeNavigation";
import type { Item } from "@/lib/editorial";
import CreatorEditor from "./CreatorEditor";
import CreatorLibrary from "./CreatorLibrary";
import s from "./creator-workspace.module.css";

type Status = "draft" | "submitted" | "changes" | "published" | "declined";
type Row = {
  id: string;
  title: string;
  version: number;
  updatedAt: string;
  status: Status;
  note: string | null;
  decidedAt: string | null;
  slug: string | null;
};
type Page = { items: Row[]; total: number; counts: Partial<Record<Status, number>> };
type Listing = Page & { binding: string; canSubmit: boolean; recoveryKey: string };
type Filters = { q: string; status: string };
type Draft = Item & { note?: string | null };

const pages = ["Overview", "Stories", "Reviews", "Projects", "Assets", "Collections"] as const;
type PageName = (typeof pages)[number];
const address = (name: PageName) => "#" + name.toLowerCase();
const endpoint = "/api/creator/editorial";
const pageSize = 20;
const everything: Filters = { q: "", status: "" };
const statuses: Record<Status, { label: string; tone?: "open" | "closed" | "attention"; next: string }> = {
  draft: { label: "Private draft", next: "Only you can see this. Finish it, then submit it." },
  submitted: { label: "With the studio", next: "The studio has your story. You don’t need to do anything yet." },
  changes: { label: "Changes requested", tone: "attention", next: "Read the studio’s note, revise and submit again." },
  published: { label: "Published", tone: "open", next: "Your story is live on Cryptic Design." },
  declined: { label: "Not accepted", tone: "closed", next: "The studio won’t publish this story. Read its note below." },
};
const planned = {
  Projects: {
    intro: "Keep the stories, artwork and notes for one idea together.",
    items: [
      ["Group your work", "Put related stories and assets in one project."],
      ["Follow progress", "See what is a draft, with the studio or published."],
      ["Submit together", "Send the parts of a project for studio review at once."],
    ],
  },
  Assets: {
    intro: "Keep your images, video, audio, 3D, documents and game files in one library, with every version.",
    items: [
      ["Add your files", "Bring in artwork and audio you have the right to use."],
      ["Record credit and rights", "Say who made each file and what permission you have."],
      ["Reuse them", "Add an asset to any of your stories."],
    ],
  },
  Collections: {
    intro: "Gather assets from several projects into one set.",
    items: [
      ["Build a set", "Choose assets from any project."],
      ["Keep it current", "A set always shows the newest version of each asset."],
    ],
  },
} as const;

class RequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(query: string, binding?: string, body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  // The binding ties this screen to the login that opened it.
  if (binding) headers["X-Creator-Workspace"] = binding;
  if (body) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(endpoint + query, {
      method: body ? "POST" : "GET",
      headers,
      body: body && JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new RequestError("Connection lost. Check your connection and try again.", 0);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new RequestError(result?.error ?? "Creator Studio is unavailable. Please try again.", response.status);
  }
  return result;
}

function When({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

function StatusLabel({ status }: { status: Status }) {
  return (
    <span className="account-status-label" data-state={statuses[status].tone}>
      {statuses[status].label}
    </span>
  );
}

function Panel({ id, eyebrow, title, intro, gated, children }: {
  id: string;
  eyebrow: string;
  title: string;
  intro?: string;
  gated?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={"account-control-section" + (gated ? " account-control-section--gated" : "")}
      aria-labelledby={id}
    >
      <header className="account-section-heading">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h2 id={id}>{title}</h2>
        </div>
        {intro && <p>{intro}</p>}
      </header>
      {children}
    </section>
  );
}

function Rows({ rows, busy, open, detailed = false }: {
  rows: Row[];
  busy: boolean;
  open: (id: string) => void;
  detailed?: boolean;
}) {
  return (
    <ul className={s.rows}>
      {rows.map((row) => {
        const editable = row.status === "draft" || row.status === "changes";
        return (
          <li key={row.id}>
            <div>
              {editable && !detailed ? (
                <button type="button" className={s.open} disabled={busy} onClick={() => open(row.id)}>
                  {row.title}
                </button>
              ) : (
                <strong>{row.title}</strong>
              )}
              <p>
                {editable ? "Saved " : "Submitted "}
                <When value={row.updatedAt} />
                {row.decidedAt && (
                  <>
                    {" · Studio replied "}
                    <When value={row.decidedAt} />
                  </>
                )}
              </p>
              {detailed && <p>{statuses[row.status].next}</p>}
            </div>
            <StatusLabel status={row.status} />
            {detailed && row.note && (
              <blockquote className={s.note}>
                <strong>Note from the studio</strong>
                <p>{row.note}</p>
              </blockquote>
            )}
            {detailed && row.status === "changes" && (
              <button type="button" className="button secondary" disabled={busy} onClick={() => open(row.id)}>
                Revise this story
              </button>
            )}
            {row.status === "published" && row.slug && (
              <Link className="button secondary" href={"/releases/" + row.slug}>
                Read the published story
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function CreatorWorkspace({ masterControl, library }: { masterControl: string | null; library: boolean }) {
  const [view, setView] = useState<PageName>("Overview");
  const [listing, setListing] = useState<Listing>();
  // The newest work to continue, shown on Overview beside the review list.
  const [open, setOpen] = useState<Row>();
  const [filters, setFilters] = useState<Filters>(everything);
  const [page, setPage] = useState(1);
  // undefined shows the current page. null is a new draft.
  const [selected, setSelected] = useState<Draft | null>();
  const [note, setNote] = useState("");
  // Each opening gets a fresh editor. Saving keeps the current one in place.
  const [session, setSession] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const latest = useRef(0);

  const fail = useCallback((cause: unknown) => {
    if (cause instanceof RequestError && cause.status === 403) setDenied(true);
    setError(cause instanceof Error ? cause.message : "Please try again.");
  }, []);

  const load = useCallback(
    async (target: PageName, next: number, search: Filters, binding?: string) => {
      // Only the newest request may change the screen.
      const turn = ++latest.current;
      const fetchPage = (status: string, q = "", number = 1) =>
        request<Listing>("?" + new URLSearchParams({ page: String(number), status, q }), binding);
      setBusy(true);
      setError("");
      try {
        const [result, work] = await Promise.all([
          target === "Stories"
            ? fetchPage(search.status, search.q, next)
            : fetchPage("reviews", "", target === "Reviews" ? next : 1),
          target === "Overview" ? fetchPage("open") : undefined,
        ]);
        if (turn !== latest.current) return;
        setListing(result);
        setOpen(work?.items.find((row) => row.status === "changes") ?? work?.items[0]);
        setPage(next);
        setFilters(search);
      } catch (cause) {
        if (turn === latest.current) fail(cause);
      } finally {
        if (turn === latest.current) setBusy(false);
      }
    },
    [fail],
  );

  useEffect(() => {
    const named = pages.find((name) => address(name) === window.location.hash) ?? "Overview";
    setView(named);
    void load(named, 1, everything);
  }, [load]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [session]);

  function show(item: Draft | null | undefined, studioNote = "") {
    moveFocus.current = true;
    setSelected(item);
    setNote(studioNote);
    setDirty(false);
    setSession((n) => n + 1);
  }

  function visit(target: PageName, result = "", search = everything) {
    if (dirty && !window.confirm("Leave this draft with unsaved changes?")) return;
    show(undefined);
    setView(target);
    setMessage(result);
    window.history.replaceState(null, "", address(target));
    if (!denied) void load(target, 1, search, listing?.binding);
  }

  async function edit(id: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { item } = await request<{ item: Draft }>("?id=" + encodeURIComponent(id), listing?.binding);
      setView("Stories");
      window.history.replaceState(null, "", address("Stories"));
      show(item, item.note ?? "");
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  function start() {
    setMessage("");
    setError("");
    setView("Stories");
    window.history.replaceState(null, "", address("Stories"));
    show(null);
  }

  async function command<T>(body: { action: string; [field: string]: unknown }) {
    setBusy(true);
    try {
      return await request<T>("", listing?.binding, body);
    } catch (cause) {
      if (!(cause instanceof RequestError)) throw cause;
      if (cause.status === 403) setDenied(true);
      if (cause.status === 409) {
        cause.message = cause.message.includes("slug")
          ? "That web address is already in use. Change it, save, then submit again."
          : "This draft changed in another tab or window. Copy your changes, then reopen it from your stories.";
      }
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  const editing = selected !== undefined && listing;
  const counts = listing?.counts ?? {};
  const started = Object.values(counts).some(Boolean);
  const loading = !listing ? (
    busy ? (
      <p className={s.quiet}>Loading your stories…</p>
    ) : (
      <button type="button" className="button secondary" onClick={() => void load(view, 1, everything)}>
        Load your stories again
      </button>
    )
  ) : null;
  const startButton = (
    <button type="button" className="button home-primary-cta" disabled={!listing || busy} onClick={start}>
      Start a draft
    </button>
  );
  const pager = listing && (listing.total > pageSize || page > 1) && (
    <nav className={s.bar} aria-label="Story pages">
      <button
        type="button"
        className="button secondary"
        disabled={busy || page <= 1}
        onClick={() => void load(view, page - 1, filters, listing.binding)}
      >
        Previous
      </button>
      <span>
        Page {page} of {Math.max(1, Math.ceil(listing.total / pageSize))}
      </span>
      <button
        type="button"
        className="button secondary"
        disabled={busy || page * pageSize >= listing.total}
        onClick={() => void load(view, page + 1, filters, listing.binding)}
      >
        Next
      </button>
    </nav>
  );
  const notices = (
    <>
      <p role="status" className={s.status}>
        {message}
      </p>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
      {denied && (
        <div className={s.panel}>
          <p>Your access changed or another account signed in. Copy any unsaved writing before you leave this page.</p>
          {/* A full reload clears this account's private state. */}
          <a className="button secondary" href="/account">
            Check your account
          </a>
        </div>
      )}
    </>
  );

  const navigation = (
    <MyHomeNavigation
      masterControl={masterControl}
      pages={pages.map((name) => ({
        label: name,
        href: address(name),
        current: view === name,
        onSelect: () => visit(name),
      }))}
    />
  );

  if (view === "Overview" && !editing)
    return (
      <>
        {navigation}
        <main className={"account-section-page " + s.studio} aria-busy={busy}>
          <AccountSectionHero
            eyebrow="My Home / Singularis stories"
            title="Creator Studio"
            description="Write Singularis stories and preview each audience’s view. Drafts stay private to you until you submit one for studio review."
            image="/images/singularis/SIN_IMG_OrbitalRingConstruction_v01.webp"
            imageAlt="A vast Singularis orbital ring under construction above a planet"
            aside={
              listing && !denied ? (
                <dl className="account-control-header__status">
                  {(Object.keys(statuses) as Status[]).map((status) => (
                    <div key={status}>
                      <dt>{statuses[status].label}</dt>
                      <dd>{counts[status] ?? 0}</dd>
                    </div>
                  ))}
                </dl>
              ) : undefined
            }
          />
          <div className="shell page-stack account-section-page__body">
            {notices}
            {!denied && (
              <>
                <Panel
                  id="next-title"
                  eyebrow="Next step"
                  title={open?.status === "changes" ? "Revise your story" : open ? "Continue your draft" : "Start a story"}
                >
                  {loading ?? (
                    <div className={s.next}>
                      {open ? (
                        <>
                          <div>
                            <strong>{open.title}</strong>
                            <p>{statuses[open.status].next}</p>
                          </div>
                          {open.note && (
                            <blockquote className={s.note}>
                              <strong>Note from the studio</strong>
                              <p>{open.note}</p>
                            </blockquote>
                          )}
                        </>
                      ) : (
                        <p>
                          {started
                            ? "You have no drafts in progress. Start another story whenever you’re ready."
                            : "No stories yet. Write a draft, preview it for each audience, then submit it to the studio."}
                        </p>
                      )}
                      <div className={s.bar}>
                        {open && (
                          <button
                            type="button"
                            className="button home-primary-cta"
                            disabled={busy}
                            onClick={() => void edit(open.id)}
                          >
                            {open.status === "changes" ? "Revise this story" : "Continue writing"}
                          </button>
                        )}
                        {open ? (
                          <button type="button" className="button secondary" disabled={busy} onClick={start}>
                            Start a draft
                          </button>
                        ) : (
                          startButton
                        )}
                      </div>
                    </div>
                  )}
                </Panel>
                <Panel
                  id="submissions-title"
                  eyebrow="Studio review"
                  title="Your submissions"
                  intro="A person at the studio reads every story. Nothing is published automatically."
                >
                  {loading ??
                    (listing!.items.length ? (
                      <>
                        <Rows rows={listing!.items.slice(0, 5)} busy={busy} open={(id) => void edit(id)} />
                        <button type="button" className={"button secondary " + s.after} onClick={() => visit("Reviews")}>
                          Open reviews
                        </button>
                      </>
                    ) : (
                      <p className={s.quiet}>You haven’t submitted a story yet.</p>
                    ))}
                </Panel>
                {library && <CreatorLibrary page="Overview" visit={visit} openStory={(id) => void edit(id)} onDirty={setDirty} />}
              </>
            )}
          </div>
        </main>
      </>
    );

  return (
    <>
      {navigation}
      <main className={"shell page-stack " + s.studio} aria-busy={busy}>
        <header className={s.bar}>
          <div>
            <div className="signal-rail" />
            <span className="eyebrow">Creator Studio</span>
            <h1 ref={heading} tabIndex={-1} className={"section-title " + s.heading}>
              {editing ? (selected ? "Edit draft" : "New draft") : view}
            </h1>
            {!editing && (
              <p className={s.intro}>
                {view === "Stories"
                  ? "Everything you’ve written, from private drafts to published stories."
                  : view === "Reviews"
                    ? "What the studio decided about each story and asset you submitted, with its note to you."
                    : planned[view as keyof typeof planned].intro}
              </p>
            )}
          </div>
          {!editing && !denied && view === "Stories" && startButton}
        </header>
        <div className={s.stack}>
          {notices}
          {editing ? (
            <>
              {note && (
                <blockquote className={s.note}>
                  <strong>Note from the studio</strong>
                  <p>{note}</p>
                </blockquote>
              )}
              <CreatorEditor
                key={session}
                library={library}
                item={selected}
                canSubmit={listing.canSubmit}
                recoveryKey={listing.recoveryKey}
                locked={denied}
                onDirty={setDirty}
                onSave={async (document) => {
                  const { item } = await command<{ item: Item }>({
                    action: "save",
                    document,
                    version: selected?.version ?? 0,
                    ...(selected && { id: selected.id }),
                  });
                  return item;
                }}
                onSaved={setSelected}
                onSubmit={async (item) => {
                  await command({ action: "submit", id: item.id, version: item.version });
                  visit("Reviews", "Submitted for studio review. The studio now has your story.");
                }}
                onClose={() => {
                  setDirty(false);
                  show(undefined);
                  setMessage("");
                  if (!denied) void load("Stories", page, filters, listing.binding);
                }}
              />
            </>
          ) : library && !denied && (view === "Projects" || view === "Assets" || view === "Collections") ? (
            <CreatorLibrary
              key={view + session}
              page={view}
              visit={visit}
              openStory={(id) => void edit(id)}
              onDirty={setDirty}
            />
          ) : view === "Projects" || view === "Assets" || view === "Collections" ? (
            <Panel id="planned-title" eyebrow="Planned" title={"What " + view.toLowerCase() + " will do"} gated>
              <dl className="account-setting-list">
                {planned[view].items.map(([name, detail]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{detail}</dd>
                  </div>
                ))}
              </dl>
              <div className={s.after}>
                <span className="account-status-label" data-state="closed">
                  Not available yet
                </span>
              </div>
            </Panel>
          ) : denied ? null : view === "Stories" ? (
            <>
              <form
                key={filters.q + "|" + filters.status}
                className="library-controls"
                role="search"
                aria-label="Your stories"
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  setMessage("");
                  void load(
                    "Stories",
                    1,
                    { q: String(data.get("q")).trim(), status: String(data.get("status")) },
                    listing?.binding,
                  );
                }}
              >
                <label>
                  Story title
                  <input name="q" type="search" maxLength={100} defaultValue={filters.q} className={s.search} />
                </label>
                <label>
                  Status
                  <select name="status" defaultValue={filters.status}>
                    <option value="">All stories</option>
                    {(Object.keys(statuses) as Status[]).map((status) => (
                      <option key={status} value={status}>
                        {statuses[status].label} ({counts[status] ?? 0})
                      </option>
                    ))}
                  </select>
                </label>
                <button className="button secondary" disabled={!listing || busy}>
                  Find stories
                </button>
                {(filters.q || filters.status) && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() => void load("Stories", 1, everything, listing?.binding)}
                  >
                    Clear filters
                  </button>
                )}
              </form>
              {loading ??
                (listing!.items.length ? (
                  <Rows rows={listing!.items} busy={busy} open={(id) => void edit(id)} />
                ) : (
                  <p className={s.panel}>
                    {filters.q || filters.status
                      ? "No stories match. Clear the filters to see them all."
                      : "No stories yet. Start a draft to begin."}
                  </p>
                ))}
              {pager}
            </>
          ) : (
            <>
              {loading ??
                (listing!.items.length ? (
                  <Rows rows={listing!.items} busy={busy} open={(id) => void edit(id)} detailed />
                ) : (
                  <p className={s.panel}>
                    Nothing here yet. When you submit a story, its status and the studio’s note appear on this page.
                  </p>
                ))}
              {pager}
              {library && <CreatorLibrary page="Reviews" visit={visit} openStory={(id) => void edit(id)} onDirty={setDirty} />}
            </>
          )}
        </div>
      </main>
    </>
  );
}
