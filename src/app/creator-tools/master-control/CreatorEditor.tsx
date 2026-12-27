"use client";

import { useEffect, useRef, useState } from "react";
import EditorialArticle from "@/components/EditorialArticle";
import {
  AUDIENCES,
  CLASSIFICATIONS,
  DESTINATIONS,
  TYPES,
  destinationsFor,
  emptyDocument,
  issues,
  mediaMark,
  placeLine,
  withoutMedia,
  project,
  suggestSlug,
  validCreatorDraft,
  type Document as Draft,
  type Item,
} from "@/lib/editorial";
import { StoryAssets } from "./StoryAssets";
import { recover, seal } from "@/app/internal/account-administration/master-control/recovery";
import form from "@/app/internal/account-administration/master-control/composer.module.css";
import s from "./creator-workspace.module.css";

type Props = {
  item: Item | null;
  library: boolean;
  canSubmit: boolean;
  recoveryKey: string;
  locked: boolean;
  onDirty: (dirty: boolean) => void;
  onSave: (document: Draft) => Promise<Item>;
  onSaved: (item: Item) => void;
  onSubmit: (item: Item) => Promise<void>;
  onClose: () => void;
};
const formats = {
  Heading: "## ",
  Paragraph: "",
  List: "- ",
  Quote: "❝ ",
  Link: "[Link text](https://example.com)",
};
const toggle = (selected: string[], value: string) =>
  selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value];
const title = (value: string) => value[0].toUpperCase() + value.slice(1);
const storageKey = (item: Item | null) => ["cry.creator", item?.id ?? "new", item?.version ?? 0].join(".");

export default function CreatorEditor({
  item,
  library,
  canSubmit,
  recoveryKey,
  locked,
  onDirty,
  onSave,
  onSaved,
  onSubmit,
  onClose,
}: Props) {
  const [d, set] = useState<Draft>(() => item?.document ?? emptyDocument("singularis"));
  const [ownSlug, setOwnSlug] = useState(Boolean(item));
  const [level, setLevel] = useState(() => AUDIENCES.find((a) => d.variants[a]) ?? "public");
  const [destination, setDestination] = useState("");
  const [audience, setAudience] = useState("public");
  const [dirty, setDirty] = useState(false);
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState<"submit" | "leave">();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [unfinished, setUnfinished] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<Draft>();
  const body = useRef<HTMLTextAreaElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const key = storageKey(item);
  const validation = issues(d, "proposal");
  const placement = d.destinations.includes(destination) ? destination : d.destinations[0];
  const allowed = AUDIENCES.slice(0, AUDIENCES.indexOf(audience) + 1);
  const article = project(d, allowed);
  const disabled = working || locked;

  // Unsaved writing survives a reload of this tab. Only ciphertext is stored.
  useEffect(() => {
    let active = true;
    async function load() {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = await recover(key, recoveryKey, raw);
      // A new draft can lack a title and address. Everything else must be valid.
      if (active && !generation.current && validCreatorDraft({ ...saved, title: "Recovery", slug: "recovery" }))
        setRecovery(saved);
    }
    void load().catch(() => {
      if (active) setError("Unsaved changes from an earlier sign-in can’t be recovered.");
    });
    return () => {
      active = false;
    };
  }, [key, recoveryKey]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (confirming) confirm.current?.focus();
  }, [confirming]);

  function forget() {
    generation.current++;
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage can be blocked. Nothing is retained in that case.
    }
  }

  function update(patch: Partial<Draft>) {
    const next = { ...d, ...patch };
    set(next);
    setDirty(true);
    onDirty(true);
    setError("");
    setNote("");
    setConfirming(undefined);
    setRecovery(undefined);
    const current = ++generation.current;
    void seal(key, recoveryKey, next)
      .then((raw) => {
        if (current === generation.current) sessionStorage.setItem(key, raw);
      })
      .catch(() => setError("This browser can’t keep unsaved changes. Save often."));
  }

  function write(text: string) {
    const variants = { ...d.variants };
    if (text) variants[level] = text;
    else delete variants[level];
    update({ variants });
  }

  function format(prefix: string) {
    const field = body.current;
    if (!field) return;
    const start = field.value.lastIndexOf("\n", field.selectionStart - 1) + 1;
    const end = field.selectionEnd;
    const selected = field.value.slice(start, end);
    // A link takes its own line and never replaces writing.
    const replacement = prefix.startsWith("[")
      ? selected + (selected ? "\n" : "") + prefix
      : selected
          .split("\n")
          .map((line) => prefix + line.replace(/^(##|-|❝) /, ""))
          .join("\n");
    write(field.value.slice(0, start) + replacement + field.value.slice(end));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + replacement.length, start + replacement.length);
    });
  }

  function place(index: number) {
    const section = d.media[index].audience;
    const text = d.variants[section] ?? "";
    const at = level === section ? (body.current?.selectionStart ?? text.length) : text.length;
    setLevel(section);
    update({ variants: { ...d.variants, [section]: placeLine(text, mediaMark(index + 1), at) } });
  }

  async function save() {
    if (disabled) return;
    setConfirming(undefined);
    const valid: boolean = validCreatorDraft(d);
    if (!valid) {
      setError(
        !d.title.trim()
          ? "Add a title before saving."
          : "Check the web address, text and links. Use plain text, and put each link on its own line.",
      );
      return;
    }
    setWorking(true);
    setError("");
    try {
      const saved = await onSave(d);
      forget();
      setDirty(false);
      onDirty(false);
      setNote("Draft saved.");
      onSaved(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your draft wasn’t saved. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function submit() {
    if (disabled || !item || dirty) return;
    setWorking(true);
    setError("");
    try {
      await onSubmit(item);
      forget();
    } catch (cause) {
      setConfirming(undefined);
      setError(cause instanceof Error ? cause.message : "Your story wasn’t submitted. Please try again.");
      setWorking(false);
    }
  }

  function field(label: string, name: "title" | "subtitle" | "author") {
    return (
      <label>
        {label}
        <input
          value={d[name]}
          maxLength={200}
          onChange={(e) =>
            update({
              [name]: e.target.value,
              ...(name === "title" && !ownSlug && { slug: suggestSlug(e.target.value) }),
            })
          }
        />
      </label>
    );
  }

  return (
    <div className={form.editor + " " + s.workspace}>
      <div className={s.toolbar}>
        <button type="button" disabled={working} onClick={() => (dirty ? setConfirming("leave") : onClose())}>
          Back to your stories
        </button>
        <span className={s.state}>{dirty ? "Unsaved changes" : item ? "Saved" : "Not saved yet"}</span>
        {confirming === "leave" && (
          <div className={s.confirm} role="group" aria-label="Leave this draft">
            <p>Leave without saving? Your unsaved changes will be discarded.</p>
            <button
              type="button"
              ref={confirm}
              onClick={() => {
                forget();
                onClose();
              }}
            >
              Discard changes
            </button>
            <button type="button" onClick={() => setConfirming(undefined)}>
              Keep editing
            </button>
          </div>
        )}
      </div>
      {recovery && (
        <div className={form.notice}>
          Unsaved changes are available in this tab.
          <button
            type="button"
            onClick={() => {
              setOwnSlug(true);
              update(recovery);
            }}
          >
            Recover changes
          </button>
          <button
            type="button"
            onClick={() => {
              forget();
              setRecovery(undefined);
            }}
          >
            Discard recovery
          </button>
        </div>
      )}
      <form
        className={form.sheet}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={disabled}>
          <legend>Story</legend>
          {field("Title", "title")}
          {field("Subtitle", "subtitle")}
          <div className={form.pair}>
            <label>
              Content type
              <select value={d.type} onChange={(e) => update({ type: e.target.value })}>
                {TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {field("Byline", "author")}
          </div>
          <label>
            Web address (slug)
            <input
              value={d.slug}
              maxLength={80}
              aria-describedby="creator-address"
              onChange={(e) => {
                setOwnSlug(true);
                update({ slug: e.target.value });
              }}
            />
          </label>
          <small id="creator-address">/releases/{d.slug || "your-story"} · Lowercase words with hyphens</small>
          <label>
            Public summary
            <textarea
              rows={3}
              maxLength={1200}
              value={d.summary}
              aria-describedby="creator-summary"
              onChange={(e) => update({ summary: e.target.value })}
            />
          </label>
          <small id="creator-summary">If published, everyone can read the title, byline and summary.</small>
          <fieldset>
            <legend>Classifications</legend>
            <div className={form.checks}>
              {CLASSIFICATIONS.map((c) => (
                <label key={c}>
                  <input
                    type="checkbox"
                    checked={d.classifications.includes(c)}
                    onChange={() => update({ classifications: toggle(d.classifications, c) })}
                  />
                  {c}
                </label>
              ))}
            </div>
          </fieldset>
        </fieldset>
        <div className={form.section}>
          <h2>Audience sections</h2>
          <small>Choose who each part is for. A reader sees only the sections their access includes.</small>
          <div className={form.buttons} role="group" aria-label="Audience section">
            {AUDIENCES.map((a) => (
              <button type="button" key={a} aria-pressed={level === a} onClick={() => setLevel(a)}>
                {title(a)}
                {d.variants[a] ? " · written" : ""}
              </button>
            ))}
          </div>
          <div className={form.buttons} role="group" aria-label="Formatting">
            {Object.entries(formats).map(([name, prefix]) => (
              <button type="button" key={name} disabled={disabled} onClick={() => format(prefix)}>
                {name}
              </button>
            ))}
          </div>
          <label>
            {title(level)} body
            <textarea
              ref={body}
              rows={12}
              readOnly={disabled}
              maxLength={30000}
              value={d.variants[level] ?? ""}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <small>Put each paragraph, list item, quote or link on its own line. HTML isn’t supported.</small>
        </div>
        {library && (
          <StoryAssets media={d.media} variants={d.variants} audience={level} disabled={disabled} onChange={(media) => update({ media })} onPlace={place} onRemove={(id) => update(withoutMedia(d, id))} onUnfinished={setUnfinished} />
        )}
        <fieldset disabled={disabled}>
          <legend>Suggested placements</legend>
          <small>The studio makes the final choice.</small>
          <div className={form.checks}>
            {destinationsFor("singularis").map((id) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={d.destinations.includes(id)}
                  onChange={() => update({ destinations: toggle(d.destinations, id) })}
                />
                {DESTINATIONS[id]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={disabled}>
          <legend>Sources and permissions</legend>
          <label>
            Where does this material come from?
            <textarea
              rows={3}
              maxLength={1200}
              value={d.provenance}
              aria-describedby="creator-sources"
              onChange={(e) => update({ provenance: e.target.value })}
            />
          </label>
          <small id="creator-sources">
            Say what is your own work, and note any sources or permissions. The studio reads this. It isn’t shown to
            readers.
          </small>
        </fieldset>
        <div className={s.actions}>
          <button className={s.primary} disabled={disabled}>
            {working && !confirming ? "Saving…" : "Save draft"}
          </button>
          {canSubmit && (
            <button
              type="button"
              disabled={disabled || dirty || !item || validation.length > 0 || unfinished !== null}
              aria-describedby="creator-submit"
              onClick={() => setConfirming("submit")}
            >
              Submit for review
            </button>
          )}
          <small id="creator-submit">
            {!canSubmit
              ? "Your current access allows private drafts only."
              : validation.length
                ? "Finish the checklist to submit."
                : unfinished !== null
                  ? `Finish the details of “${unfinished}” in Assets to submit.`
                : dirty || !item
                  ? "Save your draft to submit it."
                  : "Ready to submit."}
          </small>
        </div>
        {confirming === "submit" && (
          <div className={s.confirm} role="group" aria-label="Submit this story">
            <p>Submit this story to the studio? {d.media.length > 0 && "Its assets go with it. "}You won’t be able to edit or withdraw it here afterward. If the studio wants changes, it sends the story back with a note.</p>
            <button type="button" ref={confirm} disabled={working} onClick={() => void submit()}>
              {working ? "Submitting…" : "Submit story"}
            </button>
            <button type="button" disabled={working} onClick={() => setConfirming(undefined)}>
              Keep editing
            </button>
          </div>
        )}
        <p role="status" className={s.status}>
          {note}
        </p>
        {error && <p role="alert">{error}</p>}
      </form>
      <aside className={form.preview} aria-label="Story preview">
        <h2>Preview</h2>
        <div className={form.pair}>
          <label>
            Preview placement
            <select value={placement ?? ""} onChange={(e) => setDestination(e.target.value)}>
              {!placement && <option value="">Choose a placement</option>}
              {d.destinations.map((id) => (
                <option key={id} value={id}>
                  {DESTINATIONS[id]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Preview audience
            <select value={audience} onChange={(e) => setAudience(e.target.value)}>
              {AUDIENCES.map((a) => (
                <option key={a} value={a}>
                  {title(a)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <small>Each audience includes the ones before it.</small>
        <div className={form.frame}>
          {placement &&
            (placement === "myhome" && audience === "public" ? (
              <p>My Home appears only to signed-in members.</p>
            ) : (
              <EditorialArticle destination={placement} article={article} preview />
            ))}
          <EditorialArticle article={article} preview detail previewFiles="/api/creator/library?media=" />
        </div>
        {canSubmit && (
          <div className={form.check}>
            <h3>{validation.length ? "Before you submit" : "Checklist complete"}</h3>
            {validation.length ? (
              <ul>
                {validation.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            ) : (
              <small>The studio reviews every story before it is published.</small>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
