"use client";

import { useEffect, useRef, useState } from "react";
import {
  ASSETS,
  mediaInfo,
  mediaMark,
  placeLine,
  withoutMedia,
  AUDIENCES,
  CANON,
  CLASSIFICATIONS,
  DESTINATIONS,
  PATHS,
  PROPERTIES,
  TYPES,
  destinationsFor,
  emptyDocument,
  issues,
  project,
  validDocument,
  type Document as Draft,
  type Item,
  type Media,
} from "@/lib/editorial";
import { publicReleases } from "@/lib/releases";
import { studioVideoId } from "@/lib/video";
import type { Videos } from "./StudioVideos";
import EditorialArticle, { OperatorImage } from "@/components/EditorialArticle";
import { seal, recover } from "./recovery";
import s from "./composer.module.css";

type Props = {
  item: Item | null;
  grants: Record<string, string[]>;
  actor: string;
  recoveryKey: string;
  readOnly: boolean;
  request: <T>(params: Record<string, string>) => Promise<T>;
  onDirty: (dirty: boolean) => void;
  onSave: (doc: Draft, reason: string) => Promise<void>;
};
const toggle = (selected: string[], value: string) =>
  selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value];
const formats = {
  Heading: "## ",
  Paragraph: "",
  List: "- ",
  Quote: "❝ ",
  Link: "[Link text](https://example.com)",
};
function title(value: string) {
  return value[0].toUpperCase() + value.slice(1);
}

function Thumbnail({ media }: { media: Media }) {
  const info = mediaInfo(media.id);
  if (!info || (info.kind !== "image" && !info.viewers)) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <div className={s.thumbnail}>{info.src ? <img src={info.src} alt="" /> : <OperatorImage asset={{ id: media.id, alt: "" }} />}</div>;
}
const PlaceMedia = ({ placed }: { placed: boolean }) => <small>{placed ? "Placed in the text." : "Not placed yet, so it shows after the text."}</small>;

export default function Composer({ item, grants, actor, recoveryKey, readOnly, request, onDirty, onSave }: Props) {
  const properties = Object.keys(grants).filter(
    (id) => Object.hasOwn(PROPERTIES, id) && grants[id].includes("author"),
  );
  const [d, set] = useState(() => item?.document ?? emptyDocument(properties[0]));
  const [level, setLevel] = useState(Object.keys(d.variants)[0] ?? "public");
  const [destination, setDest] = useState(d.destinations[0] ?? "");
  const [audience, setAudience] = useState("public");
  const [mobile, setMobile] = useState(false);
  const [wide, setWide] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<Draft>();
  const [reason, setReason] = useState("");
  const body = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0);
  const key = ["cry.editorial", actor, item?.id ?? "new", item?.version ?? 0].join(".");
  const validation = issues(d);
  const placement = d.destinations.includes(destination) ? destination : d.destinations[0];
  const canMedia = grants[d.property]?.includes("media");
  const [videos, setVideos] = useState<Videos["videos"]>([]);
  useEffect(() => {
    if (readOnly || !canMedia) return;
    let active = true;
    // Without this list a story can still use every other kind of media.
    request<Videos>({ action: "videos" }).then((result) => active && setVideos(result.videos), () => {});
    return () => {
      active = false;
    };
  }, [request, readOnly, canMedia]);
  const allowed = AUDIENCES.slice(0, AUDIENCES.indexOf(audience) + 1);

  useEffect(() => {
    if (readOnly) return;
    let active = true;
    async function load() {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = await recover(key, recoveryKey, raw);
      if (
        active &&
        !generation.current &&
        grants[saved.property]?.includes("author") &&
        validDocument({ ...saved, title: "Recovery", slug: "recovery" })
      )
        setRecovery(saved);
    }
    void load().catch(() => {
      if (active) setError("Tab recovery unavailable for this session. Reopen your last saved draft.");
    });
    return () => {
      active = false;
    };
  }, [key, grants, readOnly, recoveryKey]);

  function update(patch: Partial<Draft>) {
    const next = { ...d, ...patch };
    set(next);
    onDirty(true);
    setError("");
    setRecovery(undefined);
    const current = ++generation.current;
    void seal(key, recoveryKey, next)
      .then((raw) => {
        if (current === generation.current) sessionStorage.setItem(key, raw);
      })
      .catch(() => setError("Tab recovery unavailable. Save frequently."));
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
    const replacement = prefix.startsWith("[")
      ? prefix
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
  function changeMedia(id: string, patch: Partial<Media>) {
    update({ media: d.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  }
  function field(
    label: string,
    name:
      | "title"
      | "subtitle"
      | "author"
      | "slug"
      | "seoTitle"
      | "seoDescription"
      | "socialTitle"
      | "socialDescription"
      | "provenance",
  ) {
    return (
      <label>
        {label}
        <input
          value={d[name]}
          maxLength={name === "slug" ? 80 : 200}
          disabled={name === "slug" && !!item?.revision}
          onChange={(e) => update({ [name]: e.target.value })}
        />
      </label>
    );
  }

  return (
    <div className={s.editor} data-wide={wide}>
      {recovery && !readOnly && (
        <div className={s.notice}>
          Unsaved changes are available in this tab.
          <button onClick={() => update(recovery)}>Recover changes</button>
          <button
            onClick={() => {
              sessionStorage.removeItem(key);
              setRecovery(undefined);
            }}
          >
            Discard recovery
          </button>
        </div>
      )}
      <form
        className={s.sheet}
        onSubmit={async (e) => {
          e.preventDefault();
          if (readOnly || saving) return;
          if (!validDocument(d)) {
            setError(
              "Check title and slug. Use plain text, valid links, and media that matches the selected access level.",
            );
            return;
          }
          setSaving(true);
          try {
            await onSave(d, reason.trim() || (item ? "Updated working draft" : "Created working draft"));
            generation.current++;
            try {
              sessionStorage.removeItem(key);
            } catch {
              /* The server copy was saved. */
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : "Draft save failed.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <fieldset disabled={readOnly || saving}>
          <legend>Article</legend>
          <div className={s.pair}>
            <label>
              Property
              <select
                value={d.property}
                disabled={!!item || !!d.media.length}
                onChange={(e) => update({ property: e.target.value, destinations: [], relatedReleases: [] })}
              >
                {(item ? [item.property] : properties).map((id) => (
                  <option key={id} value={id}>
                    {PROPERTIES[id]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Content type
              <select value={d.type} onChange={(e) => update({ type: e.target.value })}>
                {TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          {field("Title", "title")}
          {field("Subtitle", "subtitle")}
          <div className={s.pair}>
            {field("Canonical slug", "slug")}
            {field("Author", "author")}
          </div>
          <small>/releases/{d.slug || "article-slug"} · The first commit locks this address.</small>
          <label>
            Public summary
            <textarea
              rows={3}
              maxLength={1200}
              value={d.summary}
              onChange={(e) => update({ summary: e.target.value })}
            />
          </label>
          <small>
            The headline, summary, author, related links and social metadata are public wherever this article is
            listed.
          </small>
          <fieldset>
            <legend>Classifications</legend>
            <div className={s.checks}>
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
        <div className={s.section}>
          <h2>Audience sections</h2>
          <small>
            Write the public article or leave it blank for a summary. Each additional section requires its own
            grant.
          </small>
          <div className={s.buttons}>
            {AUDIENCES.map((a) => (
              <button type="button" key={a} aria-pressed={level === a} onClick={() => setLevel(a)}>
                {title(a)}
                {d.variants[a] ? " · written" : ""}
              </button>
            ))}
          </div>
          {!readOnly && (
            <div className={s.buttons}>
              {Object.entries(formats).map(([name, prefix]) => (
                <button type="button" key={name} disabled={saving} onClick={() => format(prefix)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <label>
            {title(level)} body
            <textarea
              ref={body}
              rows={10}
              readOnly={readOnly || saving}
              maxLength={30000}
              value={d.variants[level] ?? ""}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <small>
            One block per line. Use the toolbar for headings, lists, quotations and HTTPS links. A line such as
            [Media 1] shows that picture or video there. HTML is disabled.
          </small>
          {!readOnly && (
            <small>
              Unsaved edits can be recovered in this tab during the current session. Save before your session
              ends.
            </small>
          )}
        </div>
        <fieldset disabled={readOnly || saving}>
          <legend>Destinations</legend>
          <div className={s.checks}>
            {destinationsFor(d.property).map((id) => (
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
        <fieldset disabled={readOnly || saving || !canMedia}>
          <legend>Media</legend>
          {d.media.map((m, index) => (
            <div className={s.media} key={m.id}>
              <Thumbnail media={m} />
              <strong>{mediaMark(index + 1)} {videos.find((v) => studioVideoId(v.viewers, v.id) === m.id)?.title ?? mediaInfo(m.id)?.label}</strong>
              <label>
                Media audience
                <select value={m.audience} onChange={(e) => changeMedia(m.id, { audience: e.target.value })}>
                  {(mediaInfo(m.id)?.library ? AUDIENCES : mediaInfo(m.id)?.src || mediaInfo(m.id)?.viewers === "public" ? ["public"] : AUDIENCES.slice(1)).map((a) => (
                    <option value={a} key={a}>
                      {title(a)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {mediaInfo(m.id)?.viewers ? "Title shown with the video" : "Alt text"}
                <input
                  value={m.alt}
                  maxLength={500}
                  onChange={(e) => changeMedia(m.id, { alt: e.target.value })}
                />
              </label>
              <label>
                Credit
                <input
                  value={m.credit}
                  maxLength={200}
                  onChange={(e) => changeMedia(m.id, { credit: e.target.value })}
                />
              </label>
              {mediaInfo(m.id)?.kind !== "image" && !mediaInfo(m.id)?.viewers && (
                <label>
                  Transcript and description
                  <textarea
                    maxLength={3000}
                    value={m.transcript}
                    onChange={(e) => changeMedia(m.id, { transcript: e.target.value })}
                  />
                </label>
              )}
              <PlaceMedia placed={(d.variants[m.audience] ?? "").split("\n").some((line) => line.trim().toLowerCase() === mediaMark(index + 1).toLowerCase())} />
              <button
                type="button"
                onClick={() => {
                  setLevel(m.audience);
                  const text = d.variants[m.audience] ?? "";
                  const at = level === m.audience ? (body.current?.selectionStart ?? text.length) : text.length;
                  update({ variants: { ...d.variants, [m.audience]: placeLine(text, mediaMark(index + 1), at) } });
                }}
              >
                Place at the cursor
              </button>
              <button type="button" onClick={() => update(withoutMedia(d, m.id))}>
                Remove media
              </button>
            </div>
          ))}
          {!readOnly && canMedia && (
            <label>
              Add media
              <select
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  const video = videos.find((v) => studioVideoId(v.viewers, v.id) === id);
                  if (id)
                    update({
                      media: [
                        ...d.media,
                        {
                          id,
                          alt: video?.title ?? "",
                          credit: video?.credit ?? "",
                          transcript: "",
                          audience: (video ? video.viewers === "public" : ASSETS[id].src) ? "public" : "member",
                        },
                      ],
                    });
                }}
              >
                <option value="">Choose an asset</option>
                {Object.entries(ASSETS)
                  .filter(([id, a]) => a.property === d.property && !d.media.some((m) => m.id === id))
                  .map(([id, a]) => (
                    <option key={id} value={id}>
                      {a.label} · {a.src ? "public" : "protected test"}
                    </option>
                  ))}
                {videos
                  .filter((v) => !d.media.some((m) => m.id === studioVideoId(v.viewers, v.id)))
                  .map((v) => (
                    <option key={v.id} value={studioVideoId(v.viewers, v.id)}>
                      {v.title} · video · {v.viewers === "public" ? "public" : "only with access"}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <small>
            Public catalog assets stay public. Local gameplay captures require a protected section and test
            clearance.
          </small>
        </fieldset>
        <fieldset disabled={readOnly || saving}>
          <legend>Clearance</legend>
          <label>
            Canon classification
            <select value={d.canon} onChange={(e) => update({ canon: e.target.value })}>
              {CANON.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {field("Rights and provenance", "provenance")}
          <div className={s.checks}>
            <label>
              <input
                type="checkbox"
                checked={d.rights === "owned"}
                onChange={(e) => update({ rights: e.target.checked ? "owned" : "pending" })}
              />
              Studio owns the material
            </label>
            <label>
              <input
                type="checkbox"
                checked={d.disclosure === "cleared"}
                onChange={(e) => update({ disclosure: e.target.checked ? "cleared" : "pending" })}
              />
              Narrative cleared for local test
            </label>
          </div>
        </fieldset>
        <details>
          <summary>Related content and search previews</summary>
          <fieldset disabled={readOnly || saving}>
            <legend>Related releases</legend>
            <div className={s.checks}>
              {publicReleases()
                .filter((r) => r.productSlug === d.property)
                .map((r) => (
                  <label key={r.slug}>
                    <input
                      type="checkbox"
                      checked={d.relatedReleases.includes(r.slug)}
                      onChange={() => update({ relatedReleases: toggle(d.relatedReleases, r.slug) })}
                    />
                    {r.title}
                  </label>
                ))}
            </div>
            <label>
              Related article slugs, separated by commas
              <input
                value={d.relatedContent.join(",")}
                onChange={(e) =>
                  update({
                    relatedContent: e.target.value ? e.target.value.split(",").map((v) => v.trim()) : [],
                  })
                }
              />
            </label>
            {field("SEO title", "seoTitle")}
            {field("SEO description", "seoDescription")}
            {field("Social title", "socialTitle")}
            {field("Social description", "socialDescription")}
            <div className={s.checks}>
              <label>
                <input
                  type="checkbox"
                  checked={d.featured}
                  onChange={(e) => update({ featured: e.target.checked })}
                />
                Feature this article
              </label>
            </div>
          </fieldset>
        </details>
        {!readOnly && (
          <div className={s.save}>
            <label>
              Change summary
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} minLength={5} />
            </label>
            <button disabled={saving}>Save draft</button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
      <aside className={s.preview} aria-label="Publication preview">
        <h2>Preview</h2>
        <button type="button" aria-pressed={wide} onClick={() => setWide(!wide)}>
          {wide ? "Back to editing" : "Open full-page preview"}
        </button>
        <div className={s.pair}>
          <label>
            Preview destination
            <select value={placement ?? ""} onChange={(e) => setDest(e.target.value)}>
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
                <option value={a} key={a}>
                  {title(a)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={s.buttons}>
          {["Desktop", "Mobile"].map((v, i) => (
            <button key={v} aria-pressed={mobile === !!i} onClick={() => setMobile(!!i)}>
              {v}
            </button>
          ))}
        </div>
        <small>
          {placement ? PATHS[placement] : "Select a destination to see its listing."} · Simulated cumulative
          access
        </small>
        <div className={s.frame} data-mobile={mobile}>
          {placement &&
            (placement === "myhome" && audience === "public" ? (
              <p>My Home requires sign-in.</p>
            ) : (
              <EditorialArticle destination={placement} article={project(d, allowed)} preview />
            ))}
          {placement === "myhome" && audience === "public" && d.destinations.length === 1 ? null : (
            <EditorialArticle article={project(d, allowed)} preview detail />
          )}
        </div>
        <div className={s.check}>
          <h3>{validation.length ? "Before review" : "Local checks passed"}</h3>
          {validation.length ? (
            <ul>
              {validation.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          ) : (
            <small>The server rechecks availability, rights, placement and access before publication.</small>
          )}
        </div>
      </aside>
    </div>
  );
}
