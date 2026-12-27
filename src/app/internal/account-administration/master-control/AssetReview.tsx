"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  DECISIONS,
  decisionLabel,
  decisionTone,
  fileSize,
  KINDS,
  ORIGINS,
  type AssetKind,
  type AssetVersion,
  type Field,
} from "@/lib/creator-library";
import s from "./workspace.module.css";

type Request = <T>(params: Record<string, string>, body?: object) => Promise<T>;
type Row = {
  id: string;
  number: number;
  kind: AssetKind;
  title: string;
  credit: string;
  submittedAt: string;
} & Record<Field, string>;
type List = { items: Row[]; total: number; counts: Record<string, number>; capabilities: string[] };
type Record_ = {
  capabilities: string[];
  asset: {
    id: string;
    kind: AssetKind;
    current: AssetVersion;
    source: string | null;
    hasSource: boolean;
    usedIn: { id: string; title: string }[];
  };
};
const order: Field[] = ["rights", "review", "canon", "publication"];
const permission: Record<Field, string> = { rights: "review", review: "review", canon: "approve", publication: "publish" };
const purpose: Record<Field, string> = {
  rights: "Has the creator shown they may use this?",
  review: "Is it right for the studio to use? The creator sees this decision.",
  canon: "Is it part of the Singularis canon?",
  publication: "May readers see it? This needs verified rights and an approved review.",
};
const choices: Record<Field, [string, string][]> = {
  rights: [["verified", "Verify rights"], ["rejected", "Reject rights"], ["pending", "Reset rights check"]],
  review: [["approved", "Approve asset"], ["changes", "Send back"], ["declined", "Decline asset"]],
  canon: [["candidate", "Mark as canon candidate"], ["canon", "Mark as canon"], ["excluded", "Mark as not canon"], ["working", "Return to working"]],
  publication: [["cleared", "Clear for readers"], ["withdrawn", "Withdraw from readers"]],
};
const available = (field: Field, value: string, v: AssetVersion) => {
  if (v[field] === value) return false;
  if (field === "review") return v.review !== "changes" && v.publication !== "cleared";
  if (field === "rights") return v.publication !== "cleared";
  if (field === "publication")
    return value === "cleared" ? v.rights === "verified" && v.review === "approved" : v.publication === "cleared";
  return true;
};
const label = (field: Field, value: string) => (
  <span className="account-status-label" data-state={decisionTone(value)}>
    {decisionLabel(field, value)}
  </span>
);
const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "Please try again.");

async function readFile(id: string, number: number, download = false) {
  const response = await fetch(
    "/api/operator/editorial?" + new URLSearchParams({ action: "asset_file", id, number: String(number), ...(download && { download: "1" }) }),
    { headers: { "x-cry-operator-request": "1" }, credentials: "same-origin", cache: "no-store" },
  );
  if (!response.ok) throw new Error("This file is unavailable. Try again.");
  return response.blob();
}

function Picture({ id, version }: { id: string; version: AssetVersion }) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let active = true;
    // The workspace shows only in-memory pictures, never one loaded from an address.
    readFile(id, version.number)
      .then((blob) => {
        const reader = new FileReader();
        reader.onload = () => active && typeof reader.result === "string" && setSource(reader.result);
        reader.readAsDataURL(blob);
      })
      .catch(() => active && setSource(""));
    return () => {
      active = false;
    };
  }, [id, version.number]);
  if (!source) return <p role="status">{source === "" ? "This picture is unavailable." : "Loading the picture…"}</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={s.assetPicture} src={source} alt={version.details.description || version.details.title} />;
}

export default function AssetReview({ request, openStory, children }: { request: Request; openStory: (id: string) => void; children?: ReactNode }) {
  const [list, setList] = useState<List>();
  const [open, setOpen] = useState<Record_>();
  const [filters, setFilters] = useState({ status: "submitted", q: "" });
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<{ field: Field; value: string; label: string }>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(
    async (next: typeof filters, number: number) => {
      setBusy(true);
      setError("");
      try {
        setList(await request<List>({ action: "assets", page: String(number), ...next }));
        setFilters(next);
        setPage(number);
      } catch (cause) {
        setError(message(cause));
      } finally {
        setBusy(false);
      }
    },
    [request],
  );
  useEffect(() => {
    void load({ status: "submitted", q: "" }, 1);
  }, [load]);
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open?.asset.id, open]);

  async function inspect(id: string, number: number) {
    setBusy(true);
    setError("");
    setNote("");
    setPending(undefined);
    try {
      setOpen(await request<Record_>({ action: "asset", id, number: String(number) }));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  async function decide(reason: string) {
    if (!open || !pending) return;
    setBusy(true);
    setError("");
    const { field, value } = pending;
    const { id, current } = open.asset;
    try {
      const result = await request<Record_>(
        {},
        { action: "decide", id, number: current.number, field, was: current[field], value, reason, requestId: crypto.randomUUID() },
      );
      setPending(undefined);
      setOpen(result);
      setNote(DECISIONS[field].label + " set to “" + decisionLabel(field, value) + "”." + (field === "review" && value !== "approved" ? " The creator can read your note." : ""));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!open) return;
    setError("");
    try {
      const url = URL.createObjectURL(await readFile(open.asset.id, open.asset.current.number, true));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = open.asset.current.fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (cause) {
      setError(message(cause));
    }
  }

  const alerts = (
    <>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div role="status" className={s.message}>
        {note}
      </div>
    </>
  );
  if (open) {
    const { asset, capabilities } = open;
    const v = asset.current;
    const d = v.details;
    const facts: [string, string][] = [
      ["Description", d.description],
      ["Credit", d.credit],
      ["Transcript", d.transcript],
      ["How it was made", ORIGINS[d.origin]],
      ["Tools or models", d.tools],
      ["Source material", d.sources],
      ["Made from", asset.hasSource ? asset.source || "Another asset that hasn’t been submitted" : ""],
      ["Rights owner", d.rightsOwner],
      ["License or permission", d.rightsLicense],
      ["Proof of rights", d.rightsProof],
    ];
    const noted = pending?.field === "review" && pending.value !== "approved";
    return (
      <>
        <div>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setOpen(undefined);
              setNote("");
              void load(filters, page);
            }}
          >
            Back to assets
          </button>
        </div>
        {alerts}
        <section className={s.panel}>
          <div className={s.recordTitle}>
            <div>
              <h2 ref={heading} tabIndex={-1}>
                {d.title}
              </h2>
              <p className={s.empty}>
                {KINDS[asset.kind]} · Version {v.number} · {fileSize(v.bytes)}
                {v.submittedAt && " · Submitted " + when(v.submittedAt)}
              </p>
            </div>
            <button className="button secondary" onClick={() => void download()}>
              Download {v.fileName}
            </button>
          </div>
          {asset.kind === "image" ? (
            <Picture id={asset.id} version={v} />
          ) : (
            <p className={s.empty}>Download this file to check it. The workspace doesn’t play or open files.</p>
          )}
          <dl className="account-setting-list">
            {facts.filter(([, value]) => value).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd className={s.reason}>{value}</dd>
              </div>
            ))}
          </dl>
          {asset.usedIn.length > 0 && (
            <>
              <h3>In these stories</h3>
              <div className={s.wrap}>
                {asset.usedIn.map((story) => (
                  <button key={story.id} className={s.link} onClick={() => openStory(story.id)}>
                    {story.title}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
        <section className={s.panel}>
          <h2>Decisions</h2>
          <p className={s.empty}>Each decision stands on its own. Making one never makes another.</p>
          <ul className={s.records}>
            {order.map((field) => (
              <li key={field}>
                <div className={s.recordTitle}>
                  <div>
                    <h3>{DECISIONS[field].label}</h3>
                    <p>{purpose[field]}</p>
                  </div>
                  {label(field, v[field])}
                </div>
                {field === "review" && v.note && <p className={s.reason}>Note to the creator: {v.note}</p>}
                {capabilities.includes(permission[field]) && (
                  <div className={s.wrap}>
                    {choices[field]
                      .filter(([value]) => available(field, value, v))
                      .map(([value, text]) => (
                        <button
                          key={value}
                          className="button secondary"
                          disabled={busy}
                          aria-pressed={pending?.field === field && pending.value === value}
                          onClick={() => setPending({ field, value, label: text })}
                        >
                          {text}
                        </button>
                      ))}
                  </div>
                )}
                {pending?.field === field && (
                  <form
                    className={s.saveLink}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const reason = String(new FormData(event.currentTarget).get("reason")).replace(/\r\n?/g, "\n").trim();
                      if (reason.length < 5) setError("Write at least 5 characters.");
                      else void decide(reason);
                    }}
                  >
                    <label>
                      {noted ? "Note to the creator" : "Reason, for the studio’s history"}
                      {noted ? (
                        <textarea key={pending.value} name="reason" rows={4} maxLength={1000} required autoFocus />
                      ) : (
                        <input key={pending.value} name="reason" maxLength={300} required autoFocus />
                      )}
                    </label>
                    <div className={s.wrap}>
                      <button className="button home-primary-cta" disabled={busy}>
                        Confirm {pending.label.toLowerCase()}
                      </button>
                      <button type="button" className="button secondary" onClick={() => setPending(undefined)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      </>
    );
  }
  const statuses = Object.entries(DECISIONS.review.values).filter(([value]) => value !== "private");
  return (
    <>
      {alerts}
      <form
        key={JSON.stringify(filters)}
        className={s.search}
        role="search"
        aria-label="Creator assets"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void load({ q: String(data.get("q")).trim(), status: String(data.get("status")) }, 1);
        }}
      >
        <label>
          Asset title
          <input name="q" type="search" maxLength={100} defaultValue={filters.q} />
        </label>
        <label>
          Asset review
          <select name="status" defaultValue={filters.status}>
            <option value="">All</option>
            {statuses.map(([value, text]) => (
              <option key={value} value={value}>
                {text} ({list?.counts[value] ?? 0})
              </option>
            ))}
          </select>
        </label>
        <div className={s.wrap}>
          <button className="button home-primary-cta" disabled={busy}>
            Find assets
          </button>
        </div>
      </form>
      <section className={s.panel}>
        <h2>Creator assets {list && `(${list.total})`}</h2>
        {!list ? (
          <p className={s.empty}>{busy ? "Loading assets…" : "Assets are unavailable. Try finding them again."}</p>
        ) : list.items.length ? (
          <ul className={s.records}>
            {list.items.map((item) => (
              <li key={item.id + item.number}>
                <div className={s.recordTitle}>
                  <div>
                    <button className={s.link} disabled={busy} onClick={() => void inspect(item.id, item.number)}>
                      {item.title}
                    </button>
                    <p>
                      {KINDS[item.kind]} · Version {item.number} · {item.credit} · Submitted {when(item.submittedAt)}
                    </p>
                  </div>
                  {label("review", item.review)}
                </div>
                <p>
                  Rights: {decisionLabel("rights", item.rights)} · Canon: {decisionLabel("canon", item.canon)} ·{" "}
                  {decisionLabel("publication", item.publication)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>{filters.status === "submitted" && !filters.q ? "No assets are waiting for review." : "No assets match."}</p>
        )}
        {list && list.total > 20 && (
          <nav className={s.wrap} aria-label="Asset pages">
            <button className="button secondary" disabled={busy || page === 1} onClick={() => void load(filters, page - 1)}>
              Previous
            </button>
            <span>Page {page}</span>
            <button className="button secondary" disabled={busy || page * 20 >= list.total} onClick={() => void load(filters, page + 1)}>
              Next
            </button>
          </nav>
        )}
      </section>
      {children}
    </>
  );
}
