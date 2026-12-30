"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AUDIENCES,
  CLASSIFICATIONS,
  DESTINATIONS,
  PROPERTIES,
  STATUSES,
  TYPES,
  type Document as EditorialDocument,
  type EditorialEvent,
  type Filters,
  type Item,
  type Library,
  type Revision,
  type Summary,
} from "@/lib/editorial";
import MyHomeNavigation, { type SectionPage } from "@/components/MyHomeNavigation";
import { MASTER_CONTROL_PATH } from "@/lib/site-navigation";
import Composer from "./Composer";
import { Connections, Releases } from "./ReferencePages";
import AssetReview from "./AssetReview";
import NextRelease from "./NextRelease";
import StudioVideos from "./StudioVideos";
import MediaStorage from "./MediaStorage";
import SocialPosts from "./SocialPosts";
import s from "./workspace.module.css";

const sections = ["Overview", "Stories", "Assets", "Publishing queue", "Social posts", "Releases", "History", "Connections"] as const;
type Section = (typeof sections)[number];
type Selection = { item: Item; revisions: Revision[] };
type HistoryPage = { events: EditorialEvent[]; total: number };
const pageSize = 20;
const statuses: Record<string, string> = {
  creator: "From creators",
  draft: "Drafts",
  review: "Awaiting review",
  approved: "Approved",
  committed: "Committed",
  live: "Live",
  failures: "Failures",
  published: "Published",
  unpublished: "Unpublished",
  archived: "Archived",
};
const nextSteps: Record<string, string> = {
  creator: "Read the story, then edit it, send it back or decline it.",
  draft: "Complete the draft and request review.",
  review: "Check the preview and approve or return for changes.",
  approved: "Commit an immutable revision for publication.",
  committed: "Review the approved revision before publishing.",
  published: "Inspect the live revision or start a new draft.",
  unpublished: "Republish the last committed revision or revise it.",
  archived: "Restore as a draft to make changes.",
};

// The recorded actions that History can filter by.
const actions: Record<string, string> = {
  creator_submit: "Submitted by a creator",
  save: "Saved",
  submit: "Sent to review",
  approve: "Approved",
  commit: "Committed",
  publish: "Published",
  revise: "Revised",
  return: "Sent back to creator",
  decline: "Declined",
  unpublish: "Unpublished",
  archive: "Archived",
  restore: "Restored",
  post: "Posted to another site",
  remove_post: "Post marked as removed",
  export: "Added to the site release",
  unexport: "Removed from the site release",
  asset_rights: "Asset rights decided",
  asset_review: "Asset reviewed",
  asset_canon: "Asset canon decided",
  asset_publication: "Asset reader access decided",
};
const toCreator = ["return", "decline"];
const needsConfirmation = ["publish", "archive", "unpublish", "restore", ...toCreator];
const nextStep = (item: Summary) =>
  nextSteps[item.fromCreator && item.status === "draft" && !item.revision ? "creator" : item.status];

function commandsFor(item: Item, grants: string[], inspecting?: number) {
  const { status, liveRevision, revision } = item;
  const commands: { action: string; label: string; detail: string; revision?: number }[] = [];
  if (inspecting || status === "archived") {
    if (grants.includes("author"))
      commands.push({
        action: "restore",
        revision: inspecting,
        label: inspecting ? "Restore revision" : "Restore draft",
        detail: inspecting
          ? "Replace the working copy with revision " +
            inspecting +
            ". Unsaved or uncommitted changes will be lost. Live publications remain unchanged."
          : "Return the archived working copy to draft. Publication will require review and approval.",
      });
    return commands;
  }
  if (status === "draft" && grants.includes("review")) {
    commands.push({ action: "submit", label: "Submit for review", detail: "Lock the saved draft for review." });
  }
  if (status === "review" && grants.includes("approve")) {
    commands.push({
      action: "approve",
      label: "Approve",
      detail: "Approve this exact version for a content commit. Distribution remains unchanged.",
    });
  }
  if (status === "approved" && grants.includes("approve")) {
    commands.push({
      action: "commit",
      label: "Commit revision",
      detail: "Create an immutable revision with this content, access and distribution.",
    });
  }
  if (["committed", "unpublished"].includes(status) && grants.includes("publish")) {
    commands.push({
      action: "publish",
      label: "Publish",
      revision,
      detail: "Promote revision " + revision + " on all selected destinations in the local test environment.",
    });
  }
  if (item.fromCreator && grants.includes("review")) {
    if (!revision)
      commands.push({
        action: "return",
        label: "Send back",
        detail:
          "Return the story to its creator with your note. They get back the version they submitted, without any studio edits, and can submit it again.",
      });
    if (!liveRevision)
      commands.push({
        action: "decline",
        label: "Decline",
        detail: "Close this submission. The creator sees “Not accepted” and your note. You can restore it later.",
      });
  }
  if (status !== "draft" && grants.includes("author")) {
    commands.push({
      action: "revise",
      label: "Revise",
      detail: "Return to draft. A fresh approval and commit will be required.",
    });
  }
  if (grants.includes("publish")) {
    if (liveRevision) {
      commands.push({
        action: "unpublish",
        label: "Unpublish",
        detail:
          "Remove live revision " + liveRevision + " from all destinations. Its history remains available.",
      });
    } else if (!item.fromCreator || revision) {
      commands.push({
        action: "archive",
        label: "Archive",
        detail: "Remove this item from the active workflow. You can restore it as a draft.",
      });
    }
  }
  return commands;
}

function label(value: string) {
  return value.replace(/[._-]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function timestamp(value: string) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  if (total <= pageSize && page === 1) return null;
  return (
    <div className={s.pager}>
      <button className="button secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span>
        Page {page} of {Math.ceil(total / pageSize)}
      </span>
      <button className="button secondary" disabled={page * pageSize >= total} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

function Records({
  items,
  open,
  live = false,
}: {
  items: Summary[];
  open: (id: string, revision?: number) => void;
  live?: boolean;
}) {
  if (!items.length)
    return <p className={s.empty}>{live ? "No publications are live yet." : "No entries match this view."}</p>;
  return (
    <ul className={s.rows}>
      {items.map((item) => (
        <li key={item.id}>
          <div>
            <button
              className={s.link}
              onClick={() => open(item.id, live ? (item.liveRevision ?? undefined) : undefined)}
            >
              {item.title || "Untitled draft"}
            </button>
            <p>
              {PROPERTIES[item.property]} · {label(item.type)} · {item.author || "No byline"}
            </p>
            {item.fromCreator && <span className="account-status-label">From a creator</span>}
          </div>
          <div>
            {!live && <span className={s.state}>{label(item.status)}</span>}
            {item.liveRevision && <span className={s.live}>Live r{item.liveRevision}</span>}
            <p>
              {live ? "Published " : "Modified "}
              {timestamp((live && item.publishedAt) || item.updatedAt)}
            </p>
          </div>
          {!live && <p>{nextStep(item)}</p>}
        </li>
      ))}
    </ul>
  );
}

function Events({ events, open }: { events: EditorialEvent[]; open: (id: string) => void }) {
  if (!events.length) return <p className={s.empty}>No matching activity recorded.</p>;
  return (
    <ol className={s.events}>
      {events.map((event, i) => (
        <li key={i}>
          <div className={s.wrap}>
            <strong className={event.result === "failure" ? s.error : s.state}>
              {actions[event.action] || label(event.action)} · {event.result}
              {event.revision ? " · r" + event.revision : ""}
            </strong>
            {timestamp(event.at)}
          </div>
          {event.id ? (
            <button className={s.link} onClick={() => open(event.id)}>
              {event.title || event.id}
            </button>
          ) : (
            <p>{event.title}</p>
          )}
          <p className={s.reason}>{event.reason}</p>
          <small>
            {event.action === "creator_submit" ? "Creator " : "Operator "}
            {event.actor}
          </small>
        </li>
      ))}
    </ol>
  );
}

function Search({
  filters,
  grants,
  onSearch,
}: {
  filters: Filters;
  grants: Library["grants"];
  onSearch: (filters: Filters) => void;
}) {
  function select(
    name: keyof Filters,
    title: string,
    options: readonly string[],
    labels: Record<string, string> = {},
  ) {
    return (
      <label>
        {title}
        <select name={name} defaultValue={filters[name] || ""}>
          <option value="">All</option>
          {options.map((value) => (
            <option key={value} value={value}>
              {labels[value] || label(value)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <form
      className={s.search}
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(Object.fromEntries([...new FormData(e.currentTarget)].filter(([, value]) => value)));
      }}
    >
      <label>
        Title or slug
        <input name="q" type="search" maxLength={100} defaultValue={filters.q} />
      </label>
      {select("property", "Property", Object.keys(grants), PROPERTIES)}
      {select("type", "Content type", TYPES)}
      {select("status", "Status", STATUSES)}
      {select("origin", "Written by", ["creator", "studio"], { creator: "Creators", studio: "The studio" })}
      <details
        open={Boolean(
          filters.author ||
          filters.classification ||
          filters.destination ||
          filters.audience ||
          filters.published ||
          filters.modified,
        )}
      >
        <summary>More filters</summary>
        <div className={s.filters}>
          {select("classification", "Classification", CLASSIFICATIONS)}
          {select("destination", "Destination", Object.keys(DESTINATIONS), DESTINATIONS)}
          {select("audience", "Audience", AUDIENCES)}
          <label>
            Author
            <input name="author" maxLength={100} defaultValue={filters.author} />
          </label>
          <label>
            Published on (UTC)
            <input type="date" name="published" defaultValue={filters.published} />
          </label>
          <label>
            Modified on (UTC)
            <input type="date" name="modified" defaultValue={filters.modified} />
          </label>
        </div>
      </details>
      <div className={s.wrap}>
        <button className="button home-primary-cta">Search</button>
        <button className="button secondary" type="reset" onClick={() => onSearch({})}>
          Clear filters
        </button>
      </div>
    </form>
  );
}

function HistorySearch({ filters, onSearch }: { filters: Filters; onSearch: (filters: Filters) => void }) {
  return (
    <form
      className={s.search}
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(Object.fromEntries([...new FormData(e.currentTarget)].filter(([, value]) => value)));
      }}
    >
      <label>
        Story title
        <input name="q" type="search" maxLength={100} defaultValue={filters.q} />
      </label>
      <label>
        Action
        <select name="event" defaultValue={filters.event || ""}>
          <option value="">All</option>
          {Object.entries(actions).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Result
        <select name="result" defaultValue={filters.result || ""}>
          <option value="">All</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
        </select>
      </label>
      <div className={s.wrap}>
        <button className="button home-primary-cta">Filter history</button>
        <button className="button secondary" type="reset" onClick={() => onSearch({})}>
          Clear filters
        </button>
      </div>
    </form>
  );
}

function RevisionLog({
  revisions,
  open,
  live,
  latest,
  page,
  paginate,
}: {
  revisions: Revision[];
  open: (revision: number) => void;
  live: number | null;
  latest: number;
  page: number;
  paginate: (page: number) => void;
}) {
  if (!latest) return null;
  return (
    <section className={s.panel}>
      <h2>Committed revisions</h2>
      <ol className={s.events}>
        {revisions.map((r) => (
          <li key={r.revision}>
            <div className={s.wrap}>
              <button className={s.link} onClick={() => open(r.revision)}>
                Inspect revision {r.revision}
              </button>
              {r.revision === live && <strong className={s.live}>Live</strong>}
              {timestamp(r.createdAt)}
            </div>
            <p>{r.reason}</p>
            <p>{r.destinations.map((id) => DESTINATIONS[id] || id).join(" · ")}</p>
            <p>Variants · {r.audiences.map(label).join(" · ") || "Summary only"}</p>
            <small>Committed by {r.actor}</small>
          </li>
        ))}
      </ol>
      <Pager page={page} total={latest} onPage={paginate} />
    </section>
  );
}

const address = (section: Section) => "#" + section.toLowerCase().replace(/ /g, "-");

export default function Workspace({ csrfToken, login, siteOrigin, creatorStudio, online }: {
  csrfToken: string;
  login: ReactNode;
  siteOrigin: string;
  creatorStudio: boolean;
  online: boolean;
}) {
  const [library, setLibrary] = useState<Library>();
  const [selection, setSelection] = useState<Selection>();
  const [inspecting, setInspecting] = useState<number>();
  const [revisionPage, setRevisionPage] = useState(1);
  const [history, setHistory] = useState<HistoryPage>();
  const [historyId, setHistoryId] = useState<string>();
  const [section, setSection] = useState<Section>("Overview");
  // The editor belongs to Stories. It opens over the list.
  const [editing, setEditing] = useState(false);
  // The story that Social posts opens with, and a fresh page for each visit.
  const [social, setSocial] = useState<{ visit: number; id?: string }>({ visit: 0 });
  const [filters, setFilters] = useState<Filters>({});
  const [queue, setQueue] = useState("draft");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [expires, setExpires] = useState("");
  const [confirmation, setConfirmation] = useState<ReturnType<typeof commandsFor>[number]>();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const arrived = useRef(false);
  const item = selection?.item;
  const caps = library && item ? library.grants[item.property] || [] : [];
  const commands = item ? commandsFor(item, caps, inspecting) : [];

  useEffect(() => {
    if (confirmation && !dialog.current?.open) dialog.current?.showModal();
  }, [confirmation]);

  const lock = useCallback(() => {
    setLibrary(undefined);
    setSelection(undefined);
    setHistory(undefined);
    setHistoryId(undefined);
    setFilters({});
    setSection("Overview");
    setEditing(false);
    setConfirmation(undefined);
    setDirty(false);
    setExpires("");
    setMessage("");
    setBusy(false);
    setError("Sign in and verify your operator access to continue.");
  }, []);

  const request = useCallback(
    async function request<T>(params: Record<string, string>, body?: object) {
      const response = await fetch("/api/operator/editorial?" + new URLSearchParams(params), {
        method: body ? "POST" : "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "x-cry-operator-request": "1",
          "x-cry-operator-csrf": csrfToken,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      // A missing permission refuses one tool. Only an ended session closes the workspace.
      if (response.status === 401 || (response.status === 403 && !/permission/i.test(data.error ?? ""))) {
        lock();
        throw new Error("Sign in and verify your operator access to continue.");
      }
      if (!response.ok) throw new Error(data.error || "Operator service unavailable. Try again.");
      if (data.expiresAt) setExpires(data.expiresAt);
      return data as T;
    },
    [csrfToken, lock],
  );

  useEffect(() => {
    let active = true;
    request<Library>({ action: "list" })
      .then((result) => {
        if (active) setLibrary(result);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [request]);

  useEffect(() => {
    if (!expires) return;
    const timeout = window.setTimeout(lock, Math.max(0, Date.parse(expires) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [expires, lock]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Open the page named in the address, such as #stories, once the workspace is ready.
  useEffect(() => {
    if (!library || busy || arrived.current) return;
    arrived.current = true;
    const target = sections.find((name) => address(name) === window.location.hash);
    if (target && target !== "Overview") browse(target);
  });

  function focusHeading() {
    window.requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

  async function run(task: () => Promise<void>, protect = true) {
    if (busy || (protect && dirty && !window.confirm("Leave this draft with unsaved changes?"))) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await task();
      if (protect) setDirty(false);
      focusHeading();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load this view. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function show(target: Section, nextPage = 1, search: Filters = {}, lane = "creator", id?: string) {
    const failures = target === "Publishing queue" && lane === "failures";
    const log = target === "History" || failures;
    const query: Filters =
      target === "Stories"
        ? search
        : target === "Publishing queue" && !failures
          ? lane === "creator"
            ? { status: "draft", origin: "creator" }
            : { status: lane }
          : {};
    const result = await request<Library>({ action: "list", ...query, page: String(log ? 1 : nextPage) });
    const events = log
      ? await request<HistoryPage>({
          ...(failures ? {} : search),
          action: failures ? "failures" : "history",
          page: String(nextPage),
          ...(id ? { id } : {}),
        })
      : undefined;
    setHistory(events);
    setHistoryId(id);
    setSocial((current) => ({ visit: current.visit + 1, id: target === "Social posts" ? id : undefined }));
    setLibrary(result);
    setSection(target);
    setEditing(false);
    window.history.replaceState(null, "", address(target));
    setPage(nextPage);
    setFilters(search);
    setQueue(lane);
    setSelection(undefined);
    setInspecting(undefined);
  }

  function browse(...view: Parameters<typeof show>) {
    void run(() => show(...view));
  }

  function write() {
    void run(async () => {
      setSelection(undefined);
      setInspecting(undefined);
      setSection("Stories");
      setEditing(true);
      window.history.replaceState(null, "", address("Stories"));
    });
  }

  function open(id: string, revision?: number, nextPage = 1) {
    void run(async () => {
      const result = await request<Selection>({
        action: "get",
        id,
        page: String(nextPage),
        ...(revision ? { revision: String(revision) } : {}),
      });
      setSelection(result);
      setInspecting(revision);
      setRevisionPage(nextPage);
      setSection("Stories");
      setEditing(true);
      window.history.replaceState(null, "", address("Stories"));
    });
  }

  async function mutate(
    action: string,
    reason: string,
    payload: { document?: EditorialDocument; revision?: number; confirmed?: boolean },
  ) {
    const id = item?.id || crypto.randomUUID();
    const result = await request<{ item: Item }>(
      {},
      {
        action,
        reason,
        id,
        version: item?.version || 0,
        requestId: crypto.randomUUID(),
        ...payload,
      },
    );
    setDirty(false);
    if (action === "return") {
      // It is private to its creator again, so there is nothing left to open here.
      await show("Publishing queue");
      setMessage("Sent back. The creator can read your note, revise the story and submit it again.");
      return;
    }
    setSelection({ item: result.item, revisions: selection?.revisions || [] });
    setInspecting(undefined);
    setRevisionPage(1);
    setMessage(
      action === "save"
        ? "Draft saved."
        : action === "decline"
          ? "Declined. The creator can read your note."
          : "Change recorded. Current status is " + result.item.status + ".",
    );
    try {
      setSelection(await request<Selection>({ action: "get", id }));
    } catch {
      setError("Change recorded. Reopen the item to refresh its history.");
    }
  }

  async function save(document: EditorialDocument, reason: string) {
    setMessage("");
    setError("");
    setBusy(true);
    try {
      await mutate("save", reason, { document });
    } finally {
      setBusy(false);
    }
  }

  const navigation = (pages?: SectionPage[]) => (
    <MyHomeNavigation siteOrigin={siteOrigin} creatorStudio={creatorStudio} masterControl={MASTER_CONTROL_PATH} pages={pages} />
  );

  if (!library)
    return (
      <>
      {navigation()}
      <main className={s.gate}>
        <div className="signal-rail" />
        <h1 className="section-title">Master Control</h1>
        {busy ? (
          <p role="status">Checking operator access…</p>
        ) : (
          <>
            <p role="alert">{error}</p>
            {login}
            <button className="button home-primary-cta" onClick={() => browse("Overview")}>
              Open workspace
            </button>
          </>
        )}
      </main>
      </>
    );

  const { counts, grants } = library;
  const canAuthor = Object.values(grants).some((c) => c.includes("author"));
  const queueTabs = ["creator", "draft", "review", "approved", "committed", "live", "failures"];
  const decisions = ["creator", "review", "approved", "committed", "failures"];
  const title =
    !editing
      ? section
      : inspecting
        ? "Revision " + inspecting
        : item
          ? item.title || "Untitled draft"
          : "New story";
  const isQueue = section === "Publishing queue";
  const showingHistory = (isQueue && queue === "failures") || section === "History";

  return (
    <div className={s.workspace}>
      {navigation(
        sections.map((name) => ({
          label: name,
          href: address(name),
          current: section === name,
          onSelect: () => browse(name),
        })),
      )}
      <main className={"shell " + s.body} aria-busy={busy}>
        <div className={s.title}>
          <div>
            <div className="signal-rail" />
            <span className="kicker">Master Control</span>
            <h1 className="section-title" tabIndex={-1} ref={heading}>
              {title}
            </h1>
            <p className={s.environment}>
              <strong>{online ? "Online database" : "Local test"}</strong>
              {expires && <> · Session ends {new Date(expires).toLocaleTimeString()}</>}
            </p>
          </div>
          <div className={s.wrap}>
            {item && (
              <>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => browse("History", 1, {}, "", item.id)}
                >
                  Item history
                </button>
                <button className="button secondary" disabled={busy} onClick={() => open(item.id)}>
                  {inspecting ? "Current version" : "Reload saved copy"}
                </button>
              </>
            )}
            {!editing && section !== "Assets" && section !== "Social posts" && section !== "Releases" && section !== "Connections" && (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => browse(section, page, filters, queue, historyId)}
              >
                Refresh
              </button>
            )}
            {canAuthor && (!editing || item) && (
              <button className="button home-primary-cta" disabled={busy} onClick={write}>
                Write a story
              </button>
            )}
          </div>
        </div>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div role="status" className={s.message}>
          {busy ? "Working…" : message}
        </div>
        {section === "Overview" && (
          <>
            <div className={s.metrics}>
              {queueTabs.filter((key) => key !== "draft").map((key) => (
                <button key={key} onClick={() => browse("Publishing queue", 1, {}, key)}>
                  {statuses[key]}
                  <strong>{counts[key] ?? 0}</strong>
                </button>
              ))}
            </div>
            <div className={s.overview}>
              <div className={s.stack}>
                <section className={s.panel}>
                  <h2>Decisions waiting</h2>
                  {decisions.some((key) => counts[key]) || counts.posts || counts.assets ? (
                    decisions.map((key) =>
                      counts[key] ? (
                        <button
                          key={key}
                          className={s.link}
                          onClick={() => browse("Publishing queue", 1, {}, key)}
                        >
                          {statuses[key]} ({counts[key]}) · {nextSteps[key] || "Inspect failed operations."}
                        </button>
                      ) : null,
                    ).concat(
                      counts.assets ? (
                        <button key="assets" className={s.link} onClick={() => browse("Assets")}>
                          Creator assets ({counts.assets}) · Check the rights, then approve, send back or decline each one.
                        </button>
                      ) : null,
                      counts.posts ? (
                        <button key="posts" className={s.link} onClick={() => browse("Social posts")}>
                          Posts to remove ({counts.posts}) · Delete posts about stories that are no longer public.
                        </button>
                      ) : null,
                    )
                  ) : (
                    <p className={s.empty}>Nothing is waiting for a decision.</p>
                  )}
                </section>
                <section className={s.panel}>
                  <h2>New from creators</h2>
                  {library.submissions.length ? (
                    <Records items={library.submissions} open={open} />
                  ) : (
                    <p className={s.empty}>No new creator submissions.</p>
                  )}
                </section>
                <section className={s.panel}>
                  <h2>Recently published</h2>
                  <Records items={library.recent} open={open} live />
                </section>
                <section className={s.panel}>
                  <h2>Live by property</h2>
                  {Object.keys(grants).map((property) => (
                    <div key={property} className={s.distribution}>
                      <span>{PROPERTIES[property]}</span>
                      <strong>{library.distribution[property] ?? 0}</strong>
                    </div>
                  ))}
                </section>
              </div>
              <section className={s.panel}>
                <h2>Operator activity</h2>
                <Events events={library.events.slice(0, 4)} open={open} />
                <button className="button secondary" onClick={() => browse("History")}>
                  View history
                </button>
              </section>
            </div>
          </>
        )}
        {section === "Social posts" && (
          <SocialPosts key={social.visit} request={request} grants={grants} initial={social.id} />
        )}
        {section === "Assets" && <AssetReview key={social.visit} request={request} openStory={(id) => open(id)}><StudioVideos request={request} /></AssetReview>}
        {section === "Releases" && (
          <>
            <NextRelease request={request} grants={grants} />
            <Releases siteOrigin={siteOrigin} />
          </>
        )}
        {section === "Connections" && <><MediaStorage request={request} /><Connections /></>}
        {section === "History" && (
          <HistorySearch
            key={JSON.stringify(filters)}
            filters={filters}
            onSearch={(values) => browse("History", 1, values, "", historyId)}
          />
        )}
        {section === "Stories" && !editing && (
          <Search
            key={JSON.stringify(filters)}
            filters={filters}
            grants={grants}
            onSearch={(values) => browse("Stories", 1, values)}
          />
        )}
        {isQueue && (
          <div className={s.wrap}>
            {queueTabs.map((key) => (
              <button
                key={key}
                className="button secondary"
                aria-pressed={queue === key}
                onClick={() => browse("Publishing queue", 1, {}, key)}
              >
                {statuses[key]} ({counts[key] ?? 0})
              </button>
            ))}
          </div>
        )}
        {((section === "Stories" && !editing) || isQueue || showingHistory) && (
          <section className={s.panel}>
            <div className={s.wrap}>
              <h2>
                {isQueue
                  ? statuses[queue]
                  : showingHistory
                    ? historyId
                      ? "Item activity"
                      : "All activity"
                    : "All stories"}{" "}
                ({history?.total ?? library.total})
              </h2>
              {showingHistory && historyId && (
                <>
                  <button className={s.link} onClick={() => open(historyId)}>
                    Open item
                  </button>
                  <button className={s.link} onClick={() => browse("History")}>
                    Show all activity
                  </button>
                </>
              )}
            </div>
            {showingHistory && history ? (
              <Events events={history.events} open={open} />
            ) : (
              <Records items={library.items} open={open} />
            )}
            <Pager
              page={page}
              total={history?.total ?? library.total}
              onPage={(p) => browse(section, p, filters, queue, historyId)}
            />
          </section>
        )}
        {editing && (
          <>
            {selection && item && (
              <section className={s.workflow} aria-label="Editorial workflow">
                <div className={s.wrap}>
                  <strong className={s.state}>{inspecting ? "Historical copy" : label(item.status)}</strong>
                  {item.liveRevision && <strong className={s.live}>Live r{item.liveRevision}</strong>}
                  {item.fromCreator && item.submittedAt && (
                    <span>From a creator, submitted {timestamp(item.submittedAt)}</span>
                  )}
                  <span>
                    Version {item.version} · {timestamp(item.updatedAt)}
                  </span>
                  <span>
                    {dirty
                      ? "Save changes before continuing."
                      : inspecting
                        ? "Inspect or restore as a new draft."
                        : nextStep(item)}
                  </span>
                </div>
                <div className={s.wrap}>
                  {commands.map((c) => (
                    <button
                      key={c.action}
                      className="button secondary"
                      disabled={dirty || busy}
                      onClick={() => setConfirmation(c)}
                    >
                      {c.label}
                    </button>
                  ))}
                  {item.liveRevision && !inspecting && caps.includes("publish") && (
                    <button
                      className="button secondary"
                      disabled={dirty || busy}
                      onClick={() => browse("Social posts", 1, {}, "", item.id)}
                    >
                      Prepare a social post
                    </button>
                  )}
                </div>
              </section>
            )}
            {!canAuthor && !item ? (
              <p>Open an existing story from the list. Writing one needs author access.</p>
            ) : (
              <Composer
                key={[item?.id, item?.version, inspecting].join("-")}
                item={item || null}
                grants={grants}
                actor={library.actor}
                recoveryKey={library.recoveryKey}
                request={request}
                onDirty={setDirty}
                onSave={save}
                readOnly={!!inspecting || (!!item && (item.status !== "draft" || !caps.includes("author")))}
              />
            )}
            {selection && item && (
              <RevisionLog
                revisions={selection.revisions}
                latest={item.revision}
                live={item.liveRevision}
                open={(r) => open(item.id, r)}
                page={revisionPage}
                paginate={(p) => open(item.id, inspecting, p)}
              />
            )}
            <dialog
              ref={dialog}
              className={s.dialog}
              aria-labelledby="confirm-action"
              onClose={() => setConfirmation(undefined)}
            >
              {confirmation && item && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const reason = String(new FormData(event.currentTarget).get("reason"))
                      .replace(/\r\n?/g, "\n")
                      .trim();
                    if (reason.length < 5) return;
                    dialog.current?.close();
                    const confirmed = needsConfirmation.includes(confirmation.action);
                    void run(() =>
                      mutate(confirmation.action, reason, {
                        revision: confirmation.revision,
                        confirmed: confirmed || undefined,
                      }),
                    );
                  }}
                >
                  <h2 id="confirm-action">{confirmation.label}</h2>
                  <strong>
                    {item.title || "Untitled draft"} · v{item.version}
                  </strong>
                  <p>{confirmation.detail}</p>
                  {confirmation.action === "publish" && (
                    <p>{item.document.destinations.map((id) => DESTINATIONS[id]).join(" · ")}</p>
                  )}
                  {toCreator.includes(confirmation.action) ? (
                    <label>
                      Note to the creator
                      <textarea name="reason" rows={6} required minLength={5} maxLength={1000} />
                    </label>
                  ) : (
                    <label>
                      Reason
                      <input
                        name="reason"
                        required
                        minLength={5}
                        maxLength={300}
                        pattern=".*\S.{3,}\S.*"
                        title="Enter at least five characters."
                      />
                    </label>
                  )}
                  <div className={s.wrap}>
                    <button className="button secondary" type="button" onClick={() => dialog.current?.close()}>
                      Cancel
                    </button>
                    <button className="button home-primary-cta">Confirm {confirmation.label.toLowerCase()}</button>
                  </div>
                </form>
              )}
            </dialog>
          </>
        )}
      </main>
    </div>
  );
}
