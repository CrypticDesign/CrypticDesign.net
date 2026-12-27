"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  DECISIONS,
  decisionLabel,
  decisionTone,
  detailIssues,
  detailLimit,
  emptyDetails,
  FILE_TYPES,
  fileSize,
  KINDS,
  LIBRARY_LIMIT,
  ORIGINS,
  type Asset,
  type AssetRecord,
  type AssetVersion,
  type Collection,
  type CreatorLibrary as Library,
  type Details,
  type Field,
  type Project,
} from "@/lib/creator-library";
import form from "@/app/internal/account-administration/master-control/composer.module.css";
import { changeLibrary, fileAddress, LibraryError, readLibrary, uploadFile } from "./library-client";
import s from "./creator-workspace.module.css";

type Page = "Overview" | "Reviews" | "Projects" | "Assets" | "Collections";
type Loaded = Library & { binding: string; canSubmit: boolean };
type Props = {
  page: Page;
  visit: (page: "Projects" | "Assets" | "Collections") => void;
  openStory: (id: string) => void;
  onDirty: (dirty: boolean) => void;
};
type Change = <T>(body: object) => Promise<T>;
const storyStatuses: Record<string, string> = {
  draft: "Private draft",
  submitted: "With the studio",
  changes: "Changes requested",
  published: "Published",
  declined: "Not accepted",
};
const accepted = Object.keys(FILE_TYPES)
  .map((extension) => "." + extension)
  .join(",");
const nameOf = (asset: Asset) => asset.current.details.title || asset.current.fileName;
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "Please try again.");
// An asset or group to open after moving to another page, such as from a project to one of its assets.
let requested: string | undefined;

function When({ value }: { value: string }) {
  return (
    <time dateTime={value}>{new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
  );
}
function Decision({ field, value }: { field: Field; value: string }) {
  return (
    <span className="account-status-label" data-state={decisionTone(value)}>
      {decisionLabel(field, value)}
    </span>
  );
}
function Preview({ asset, version }: { asset: Asset; version: AssetVersion }) {
  const source = fileAddress(asset.id, version.number);
  const label = version.details.description || version.details.title || version.fileName;
  if (asset.kind === "image")
    // The image comes from the creator's private library, never through a shared optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={s.preview} src={source} alt={label} />;
  if (asset.kind === "audio") return <audio controls preload="none" src={source} aria-label={label} />;
  if (asset.kind === "video") return <video className={s.preview} controls playsInline preload="none" src={source} aria-label={label} />;
  return <p>Browsers can’t show this kind of file here. Download it to check it.</p>;
}

function AssetRows({ assets, projects, open, detailed = false }: {
  assets: Asset[];
  projects: Project[];
  open: (id: string) => void;
  detailed?: boolean;
}) {
  return (
    <ul className={s.rows}>
      {assets.map((asset) => {
        const { current } = asset;
        const project = projects.find((candidate) => candidate.id === asset.project);
        return (
          <li key={asset.id}>
            <div className={s.asset}>
              {asset.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileAddress(asset.id, current.number)} alt="" loading="lazy" />
              ) : (
                <span aria-hidden="true">{KINDS[asset.kind]}</span>
              )}
              <div>
                <button type="button" className={s.open} onClick={() => open(asset.id)}>
                  {nameOf(asset)}
                </button>
                <p>
                  {[KINDS[asset.kind], fileSize(current.bytes), "Version " + current.number, project?.name].filter(Boolean).join(" · ")}
                </p>
                {detailed && (
                  <p>
                    Rights: {decisionLabel("rights", current.rights)} · {decisionLabel("publication", current.publication)}
                  </p>
                )}
              </div>
            </div>
            <Decision field="review" value={current.review} />
            {detailed && current.note && <StudioNote note={current.note} />}
          </li>
        );
      })}
    </ul>
  );
}
function StudioNote({ note }: { note: string }) {
  return (
    <blockquote className={s.note}>
      <strong>Note from the studio</strong>
      <p>{note}</p>
    </blockquote>
  );
}
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="account-control-section" aria-labelledby={id}>
      <header className="account-section-heading">
        <div>
          <h2 id={id}>{title}</h2>
        </div>
      </header>
      {children}
    </section>
  );
}

function AddAsset({ library, change, added }: { library: Loaded; change: Change; added: (id: string) => void }) {
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    if (!(file instanceof File) || !file.name) return setError("Choose a file first.");
    setError("");
    setProgress(0);
    try {
      const sent = await uploadFile(library.binding, file, setProgress);
      const title = String(data.get("title")).trim() || file.name.replace(/\.[^.]+$/, "").replace(/[<>]/g, "").slice(0, 200);
      const { asset } = await change<{ asset: AssetRecord }>({
        action: "add_asset",
        ...sent,
        details: { ...emptyDetails(), title },
        ...(data.get("project") && { project: data.get("project") }),
        ...(data.get("parent") && { parent: data.get("parent") }),
      });
      added(asset.id);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setProgress(undefined);
    }
  }
  return (
    <Section id="add-asset" title="Add an asset">
      <form className={s.form} onSubmit={(event) => void submit(event)}>
        <label>
          File
          <input name="file" type="file" accept={accepted} aria-describedby="file-help" />
        </label>
        <p id="file-help" className={s.quiet}>
          Images, video, audio, 3D, documents or zipped game files, up to 50 MB. Only you can see it until you submit it.
        </p>
        <div className={s.pair}>
          <label>
            Title
            <input name="title" maxLength={200} />
          </label>
          <label>
            Project
            <select name="project" defaultValue="">
              <option value="">No project</option>
              {library.projects.filter((p) => !p.archived).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Made from
            <select name="parent" defaultValue="">
              <option value="">Not made from another asset</option>
              {library.assets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {nameOf(asset)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={s.formActions}>
          <button className="button home-primary-cta" disabled={progress !== undefined}>
            {progress === undefined ? "Add asset" : progress < 100 ? `Uploading ${progress}%` : "Checking the file…"}
          </button>
          <span className={s.quiet}>
            {fileSize(library.bytes)} of {fileSize(LIBRARY_LIMIT)} used
          </span>
        </div>
        {error && (
          <p role="alert" className={s.error}>
            {error}
          </p>
        )}
      </form>
    </Section>
  );
}

function AssetEditor({ start, library, change, close, onDirty, saved }: {
  start: AssetRecord;
  library: Loaded;
  change: Change;
  close: () => void;
  onDirty: (dirty: boolean) => void;
  saved: () => void;
}) {
  const [asset, setAsset] = useState(start);
  const [d, set] = useState(start.current.details);
  const [project, setProject] = useState(start.project ?? "");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const { current } = asset;
  const editable = current.review === "private" || current.review === "changes";
  const issues = detailIssues(asset.kind, d);

  function touch() {
    setDirty(true);
    onDirty(true);
    setNote("");
    setError("");
    setConfirming(false);
  }
  async function act(work: () => Promise<{ asset: AssetRecord }>, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const result = await work();
      setAsset(result.asset);
      set(result.asset.current.details);
      setDirty(false);
      onDirty(false);
      setNote(done);
      saved();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
      setConfirming(false);
      setProgress(undefined);
    }
  }
  const base = { id: asset.id, version: asset.version };
  const save = () =>
    act(() => change({ action: "save_asset", ...base, project: project || null, details: editable ? d : current.details }), "Asset saved.");
  const field = (key: keyof Details, label: string, help?: string, rows = 0) => {
    const props = {
      value: d[key],
      maxLength: detailLimit(key),
      readOnly: !editable,
      "aria-describedby": help && "help-" + key,
      onChange: (e: { target: { value: string } }) => {
        set({ ...d, [key]: e.target.value });
        touch();
      },
    };
    return (
      <>
        <label>
          {label}
          {rows ? <textarea rows={rows} {...props} /> : <input {...props} />}
        </label>
        {help && <small id={"help-" + key}>{help}</small>}
      </>
    );
  };

  return (
    <div className={form.editor + " " + s.workspace}>
      <div className={s.toolbar}>
        <button type="button" disabled={busy} onClick={() => { if (!dirty || window.confirm("Leave without saving your changes?")) close(); }}>
          Back to your assets
        </button>
        <span className={s.state}>{dirty ? "Unsaved changes" : "Saved"}</span>
      </div>
      <form className={form.sheet} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {current.note && <StudioNote note={current.note} />}
        {!editable && (
          <p className={form.notice}>
            {current.review === "submitted"
              ? "The studio is reviewing this version, so its details are locked."
              : "This version was reviewed, so its details are locked. Add a version to change them."}
          </p>
        )}
        <fieldset disabled={busy}>
          <legend>About this asset</legend>
          {field("title", "Title")}
          {field("description", "Description", "Say what it shows or sounds like, for people who can’t see or hear it.", 2)}
          {(asset.kind === "audio" || asset.kind === "video") && field("transcript", "Transcript", undefined, 4)}
          {field("credit", "Credit line")}
          <label>
            Project
            <select value={project} onChange={(e) => { setProject(e.target.value); touch(); }}>
              <option value="">No project</option>
              {library.projects.filter((p) => !p.archived || p.id === asset.project).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <fieldset disabled={busy || !editable}>
          <legend>How it was made</legend>
          <label>
            Origin
            <select value={d.origin} onChange={(e) => { set({ ...d, origin: e.target.value }); touch(); }}>
              <option value="">Choose one</option>
              {Object.entries(ORIGINS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {field("tools", "Tools or models", "Name each tool, and the version of any AI model.", 2)}
          {field("sources", "Source material", "Say what it was based on. A prompt alone isn’t enough.", 2)}
        </fieldset>
        <fieldset disabled={busy || !editable}>
          <legend>Rights</legend>
          {field("rightsOwner", "Rights owner")}
          {field("rightsLicense", "License or permission")}
          {field("rightsProof", "Proof of rights", "For example, a signed agreement, a receipt or your layered working file.", 2)}
        </fieldset>
        <div className={s.actions}>
          <button className={s.primary} disabled={busy || !dirty}>
            Save asset
          </button>
          {library.canSubmit && editable && (
            <button type="button" disabled={busy || dirty || issues.length > 0} aria-describedby="asset-submit" onClick={() => setConfirming(true)}>
              Submit for review
            </button>
          )}
          <small id="asset-submit">
            {!editable ? "" : !library.canSubmit ? "Your current access allows private work only." : issues.length ? "Finish the checklist to submit." : dirty ? "Save your changes to submit." : "Ready to submit."}
          </small>
        </div>
        {confirming && (
          <div className={s.confirm} role="group" aria-label="Submit this asset">
            <p>Send this version to the studio? Its details lock until the studio replies.</p>
            <button type="button" autoFocus disabled={busy} onClick={() => void act(() => change({ action: "submit_asset", ...base }), "Submitted for studio review.")}>
              Submit asset
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)}>
              Keep editing
            </button>
          </div>
        )}
        <p role="status" className={s.status}>
          {note}
        </p>
        {error && <p role="alert">{error}</p>}
      </form>
      <aside className={form.preview} aria-label="Asset file and history">
        <h2>{KINDS[asset.kind]}</h2>
        <Preview key={current.number} asset={asset} version={current} />
        <dl className={s.facts}>
          {(["review", "rights", "canon", "publication"] as const).map((key) => (
            <div key={key}>
              <dt>{DECISIONS[key].label}</dt>
              <dd>
                <Decision field={key} value={current[key]} />
              </dd>
            </div>
          ))}
        </dl>
        {editable && issues.length > 0 && (
          <div className={form.check}>
            <h3>Before you submit</h3>
            <ul>
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
        <h3>Versions</h3>
        <ul className={s.plain}>
          {asset.versions.map((version) => (
            <li key={version.number}>
              <strong>Version {version.number}</strong> · {fileSize(version.bytes)} · {decisionLabel("review", version.review)}
              <br />
              <a href={fileAddress(asset.id, version.number, true)} download>
                Download {version.fileName}
              </a>
            </li>
          ))}
        </ul>
        {current.review !== "submitted" && (
          <label>
            {progress === undefined ? "Add a version" : progress < 100 ? `Uploading ${progress}%` : "Checking the file…"}
            <input
              type="file"
              accept={accepted}
              disabled={busy || dirty}
              aria-describedby="version-help"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file)
                  void act(async () => {
                    const sent = await uploadFile(library.binding, file, setProgress);
                    return change({ action: "add_version", ...base, ...sent });
                  }, "Version added. Earlier versions are kept.");
              }}
            />
          </label>
        )}
        {!editable && current.review !== "submitted" && (
          <button type="button" disabled={busy || dirty} onClick={() => void act(() => change({ action: "add_version", ...base }), "Version added with the same file. You can change its details.")}>
            Add a version with the same file
          </button>
        )}
        <small id="version-help">
          {dirty ? "Save your changes before adding a version." : "A new version starts private. The studio reviews each version on its own."}
        </small>
        <h3>Connections</h3>
        <ul className={s.plain}>
          {asset.parent && <li>Made from {asset.source || "another asset"}, version {asset.parent.number}</li>}
          {asset.derived.map((child) => (
            <li key={child.id}>Used to make {child.title || "another asset"}</li>
          ))}
          {asset.usedIn.map((story) => (
            <li key={story}>In the story “{story}”</li>
          ))}
          {!asset.parent && !asset.derived.length && !asset.usedIn.length && <li>Not connected to other work yet.</li>}
        </ul>
        <h3>History</h3>
        <ul className={s.plain}>
          {asset.history.map((event) => (
            <li key={event.id}>
              {describe(event)} · <When value={event.at} />
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
function describe(event: AssetRecord["history"][number]) {
  if (event.studio) return `Studio: ${DECISIONS[event.action as Field].label} set to ${decisionLabel(event.action as Field, event.detail).toLowerCase()}`;
  const actions: Record<string, string> = { create: "Added", version: "Version " + event.number + " added", save: "Details saved", submit: "Submitted" };
  return (actions[event.action] ?? event.action) + (event.action === "submit" && event.detail ? " " + event.detail[0].toLowerCase() + event.detail.slice(1) : "");
}

function GroupEditor({ kind, group, library, change, close, openAsset, openStory, onDirty, refresh }: {
  kind: "project" | "collection";
  group: Project | Collection | null;
  library: Loaded;
  change: Change;
  close: (note?: string) => void;
  openAsset: (id: string) => void;
  openStory: (id: string) => void;
  onDirty: (dirty: boolean) => void;
  refresh: () => Promise<void>;
}) {
  const [name, setName] = useState(group?.name ?? "");
  const [summary, setSummary] = useState(group?.summary ?? "");
  const [chosen, setChosen] = useState<string[]>(group && "assets" in group ? group.assets : []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const project = group && "stories" in group ? group : null;
  const inside = library.assets.filter((asset) => project && asset.project === project.id);

  async function act(body: object, note: string) {
    setBusy(true);
    setError("");
    try {
      await change(body);
      close(note);
    } catch (cause) {
      setError(message(cause));
      setBusy(false);
    }
  }
  async function move(id: string, target: string | null) {
    setBusy(true);
    setError("");
    try {
      await change({ action: "story_project", id, project: target });
      await refresh();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const save = (archived: boolean, note: string) =>
    act(
      {
        action: "save_" + kind,
        version: group?.version ?? 0,
        ...(group && { id: group.id }),
        name,
        summary,
        archived,
        ...(kind === "collection" && { assets: chosen }),
      },
      note,
    );
  const label = kind === "project" ? "Project" : "Collection";
  return (
    <>
      <section className="account-control-section" aria-labelledby="group-title">
        <header className="account-section-heading">
          <div>
            <span className="eyebrow">{group ? label : "New " + kind}</span>
            <h2 id="group-title" ref={heading} tabIndex={-1} className={s.heading}>
              {group?.name ?? "Start a " + kind}
            </h2>
          </div>
        </header>
        <form className={s.form} noValidate onSubmit={(e) => { e.preventDefault(); void save(group?.archived ?? false, label + " saved."); }}>
          <label>
            Name
            <input value={name} maxLength={120} onChange={(e) => { setName(e.target.value); onDirty(true); }} />
          </label>
          <label>
            Summary
            <textarea rows={3} value={summary} maxLength={1200} onChange={(e) => { setSummary(e.target.value); onDirty(true); }} />
          </label>
          {kind === "collection" && (
            <fieldset>
              <legend>Assets in this collection ({chosen.length})</legend>
              {library.assets.length ? (
                <div className={form.checks}>
                  {library.assets.map((asset) => (
                    <label key={asset.id}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(asset.id)}
                        onChange={() => { setChosen(chosen.includes(asset.id) ? chosen.filter((id) => id !== asset.id) : [...chosen, asset.id]); onDirty(true); }}
                      />
                      {nameOf(asset)}
                    </label>
                  ))}
                </div>
              ) : (
                <p className={s.quiet}>You have no assets yet. Add them on the Assets page.</p>
              )}
            </fieldset>
          )}
          <div className={s.formActions}>
            <button className="button home-primary-cta" disabled={busy || !name.trim()}>
              Save {kind}
            </button>
            {group && (
              <button type="button" className="button secondary" disabled={busy} onClick={() => void save(!group.archived, group.archived ? label + " restored." : label + " archived. You can restore it at any time.")}>
                {group.archived ? "Restore" : "Archive"} {kind}
              </button>
            )}
            <button type="button" className="button secondary" disabled={busy} onClick={() => close()}>
              Back to {kind}s
            </button>
          </div>
          {error && (
            <p role="alert" className={s.error}>
              {error}
            </p>
          )}
        </form>
      </section>
      {project && (
        <>
          <Section id="project-stories" title={`Stories (${project.stories.length})`}>
            <ul className={s.rows}>
              {project.stories.map((story) => (
                <li key={story.id}>
                  <div>
                    {story.status === "draft" || story.status === "changes" ? (
                      <button type="button" className={s.open} onClick={() => openStory(story.id)}>
                        {story.title}
                      </button>
                    ) : (
                      <strong>{story.title}</strong>
                    )}
                  </div>
                  <span className="account-status-label" data-state={story.status === "published" ? "open" : decisionTone(story.status)}>
                    {storyStatuses[story.status]}
                  </span>
                  <button type="button" className="button secondary" disabled={busy} aria-label={`Take ${story.title} out of this project`} onClick={() => void move(story.id, null)}>
                    Take out
                  </button>
                </li>
              ))}
            </ul>
            <div className={s.form + " " + s.after}>
              {library.stories.some((story) => story.project !== project.id) ? (
                <label>
                  Add a story to this project
                  <select value="" disabled={busy} onChange={(e) => e.target.value && void move(e.target.value, project.id)}>
                    <option value="">Choose a story</option>
                    {library.stories.filter((story) => story.project !== project.id).map((story) => (
                      <option key={story.id} value={story.id}>
                        {story.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                !project.stories.length && <p className={s.quiet}>You have no stories yet. Start one on the Stories page.</p>
              )}
            </div>
          </Section>
          <Section id="project-assets" title={`Assets (${inside.length})`}>
            {inside.length ? (
              <AssetRows assets={inside} projects={library.projects} open={openAsset} />
            ) : (
              <p className={s.quiet}>No assets here yet. On the Assets page, choose this project for an asset.</p>
            )}
          </Section>
        </>
      )}
    </>
  );
}

export default function CreatorLibrary({ page, visit, openStory, onDirty }: Props) {
  const [library, setLibrary] = useState<Loaded>();
  const [asset, setAsset] = useState<AssetRecord>();
  // undefined shows the list. null starts a new one.
  const [group, setGroup] = useState<string | null>();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [filters, setFilters] = useState({ q: "", kind: "", project: "", review: "" });
  const active = useRef(true);

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await readLibrary<Loaded>();
      if (active.current) setLibrary(result);
    } catch (cause) {
      if (active.current) setError(message(cause));
    }
  }, []);
  const openAsset = useCallback(async (id: string) => {
    setError("");
    setNote("");
    try {
      const result = await readLibrary<{ asset: AssetRecord }>("?id=" + id);
      if (active.current) {
        setAsset(result.asset);
        window.scrollTo(0, 0);
      }
    } catch (cause) {
      if (active.current) setError(message(cause));
    }
  }, []);
  useEffect(() => {
    active.current = true;
    void load();
    if (requested && page === "Assets") void openAsset(requested);
    if (requested && page === "Projects") setGroup(requested);
    if (page === "Assets" || page === "Projects") requested = undefined;
    return () => {
      active.current = false;
    };
  }, [load, openAsset, page]);

  function go(target: "Projects" | "Assets", id: string) {
    requested = id;
    visit(target);
  }
  const notices = (
    <>
      <p role="status" className={s.status}>
        {note}
      </p>
      {error && (
        <div className={s.panel}>
          <p role="alert" className={s.error}>
            {error}
          </p>
          <button type="button" className="button secondary" onClick={() => void load()}>
            Load your library again
          </button>
        </div>
      )}
    </>
  );
  if (!library) return error ? notices : <p className={s.quiet}>Loading your library…</p>;
  const change: Change = async (body) => {
    try {
      return await changeLibrary(library.binding, body);
    } catch (cause) {
      // Another tab can change the same work. Keep the newest list ready behind this screen.
      if (cause instanceof LibraryError && cause.status === 409) void load();
      throw cause;
    }
  };
  const { projects, assets, collections } = library;

  if (page === "Overview")
    return (
      <Section id="library-title" title="Your projects and assets">
        {projects.some((p) => !p.archived) ? (
          <ul className={s.rows}>
            {projects.filter((p) => !p.archived).slice(0, 3).map((p) => (
              <li key={p.id}>
                <div>
                  <button type="button" className={s.open} onClick={() => go("Projects", p.id)}>
                    {p.name}
                  </button>
                  <p>
                    Stories: {p.stories.length} · Assets: {assets.filter((a) => a.project === p.id).length}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.quiet}>Start a project to keep the stories and assets for one idea together.</p>
        )}
        <div className={s.formActions + " " + s.after}>
          <button type="button" className="button secondary" onClick={() => visit("Projects")}>
            Open projects
          </button>
          <button type="button" className="button secondary" onClick={() => visit("Assets")}>
            Open assets ({assets.length})
          </button>
        </div>
      </Section>
    );
  if (page === "Reviews") {
    const sent = assets.filter((a) => a.current.review !== "private");
    return (
      <Section id="asset-reviews" title="Asset reviews">
        {sent.length ? (
          <AssetRows assets={sent} projects={projects} open={(id) => go("Assets", id)} detailed />
        ) : (
          <p className={s.quiet}>Nothing here yet. When you submit an asset, the studio’s decision appears here.</p>
        )}
      </Section>
    );
  }
  if (page === "Assets") {
    if (asset)
      return (
        <AssetEditor
          key={asset.id}
          start={asset}
          library={library}
          change={change}
          onDirty={onDirty}
          saved={() => void load()}
          close={() => {
            onDirty(false);
            setAsset(undefined);
            void load();
          }}
        />
      );
    const found = assets.filter(
      (a) =>
        nameOf(a).toLowerCase().includes(filters.q.trim().toLowerCase()) &&
        (!filters.kind || a.kind === filters.kind) &&
        (!filters.review || a.current.review === filters.review) &&
        (!filters.project || a.project === filters.project),
    );
    const select = (name: "kind" | "project" | "review", label: string, options: [string, string][]) => (
      <label>
        {label}
        <select value={filters[name]} onChange={(e) => setFilters({ ...filters, [name]: e.target.value })}>
          <option value="">All</option>
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
    );
    return (
      <>
        {notices}
        <AddAsset
          library={library}
          change={change}
          added={(id) => {
            void load();
            void openAsset(id);
          }}
        />
        {assets.length > 0 && (
          <div className="library-controls" role="search" aria-label="Your assets">
            <label>
              Asset title
              <input type="search" className={s.search} maxLength={100} value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
            </label>
            {select("kind", "Kind", Object.entries(KINDS))}
            {select("project", "Project", projects.map((p) => [p.id, p.name]))}
            {select("review", "Review", Object.entries(DECISIONS.review.values))}
          </div>
        )}
        {found.length ? (
          <AssetRows assets={found} projects={projects} open={(id) => void openAsset(id)} />
        ) : (
          <p className={s.panel}>{assets.length ? "No assets match. Change the filters to see more." : "No assets yet. Add your first file above."}</p>
        )}
      </>
    );
  }

  const kind = page === "Projects" ? "project" : "collection";
  const groups: (Project | Collection)[] = page === "Projects" ? projects : collections;
  if (group !== undefined)
    return (
      <>
        {notices}
        <GroupEditor
          key={(group ?? "new") + (groups.find((g) => g.id === group)?.version ?? 0)}
          kind={kind}
          group={groups.find((g) => g.id === group) ?? null}
          library={library}
          change={change}
          onDirty={onDirty}
          refresh={load}
          openStory={openStory}
          openAsset={(id) => go("Assets", id)}
          close={(result) => {
            void load();
            onDirty(false);
            setNote(result ?? "");
            setGroup(undefined);
          }}
        />
      </>
    );
  return (
    <>
      {notices}
      <div>
        <button type="button" className="button home-primary-cta" onClick={() => { setNote(""); setGroup(null); }}>
          Start a {kind}
        </button>
      </div>
      {groups.length ? (
        <ul className={s.rows}>
          {groups.map((g) => (
            <li key={g.id}>
              <div>
                <button type="button" className={s.open} onClick={() => { setNote(""); setGroup(g.id); }}>
                  {g.name}
                </button>
                <p>
                  {"stories" in g
                    ? `Stories: ${g.stories.length} · Assets: ${assets.filter((a) => a.project === g.id).length}`
                    : `Assets: ${g.assets.length}`}
                  {" · Updated "}
                  <When value={g.updatedAt} />
                </p>
                {g.summary && <p>{g.summary}</p>}
              </div>
              {g.archived && <span className="account-status-label">Archived</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.panel}>
          {kind === "project" ? "No projects yet. Start one to group your stories and assets." : "No collections yet. Start one to gather assets from your projects."}
        </p>
      )}
    </>
  );
}
