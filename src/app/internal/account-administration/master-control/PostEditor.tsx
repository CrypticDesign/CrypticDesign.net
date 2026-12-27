"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  CHANNELS,
  MAX_PARTS,
  POST_LIMITS,
  SHAPES,
  fromStudioTime,
  hasLink,
  partLength,
  partText,
  postAddress,
  postChecks,
  postLink,
  showTime,
  studioTime,
  suggestPost,
  xPart,
  type Channel,
  type Picture,
  type Plan,
  type Postable,
  type Shape,
  type Words,
} from "@/lib/social";
import { OperatorImage } from "@/components/EditorialArticle";
import w from "./workspace.module.css";
import s from "./social.module.css";

export type Request = <T>(params: Record<string, string>, body?: object) => Promise<T>;
export type Send = (body: { action: string; id: string; version: number; [field: string]: unknown }) => Promise<Plan | undefined>;
type PageState = "checking" | "live" | "missing" | "unknown";
const channels = Object.keys(CHANNELS) as Channel[];
const partName = (channel: Channel, index: number) => (index === 0 ? "Post" : channel === "x" ? "Reply " + index : "First comment");
const same = (a: Words, b: Words) => JSON.stringify([a.parts, a.linkLast, a.tracked]) === JSON.stringify([b.parts, b.linkLast, b.tracked]);

function PostPictures({ item, pictures }: { item: Postable; pictures: Picture[] }) {
  const [index, setIndex] = useState(0);
  const [shape, setShape] = useState<Shape>("wide");
  const [source, setSource] = useState<{ key: string; url: string; blob: Blob } | null>();
  const [note, setNote] = useState("");
  const picture = pictures[index];
  const key = picture.id + shape;
  useEffect(() => {
    const controller = new AbortController();
    setSource(undefined);
    fetch("/api/operator/editorial?" + new URLSearchParams({ action: "social_picture", id: item.id, media: picture.id, shape }), {
      headers: { "x-cry-operator-request": "1" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.blob() : Promise.reject()))
      .then((blob) => {
        const reader = new FileReader();
        reader.onload = () => !controller.signal.aborted && setSource({ key, url: String(reader.result), blob });
        reader.readAsDataURL(blob);
      })
      .catch(() => !controller.signal.aborted && setSource(null));
    return () => controller.abort();
  }, [item.id, picture.id, shape, key]);
  function download() {
    if (!source) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(source.blob);
    link.download = `${item.slug}-${index + 1}-${shape}.jpg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    setNote("Saved to your downloads. Drag it into the post.");
  }
  const [width, height] = SHAPES[shape].size;
  return (
    <details className={s.pictures}>
      <summary>Pictures for this post ({pictures.length})</summary>
      <div className={s.pictureTools}>
        <div className={w.wrap} role="group" aria-label="Choose a picture">
          {pictures.map((candidate, n) => (
            <button key={candidate.id} type="button" className="button secondary" aria-pressed={n === index} aria-label={"Picture " + (n + 1) + ": " + candidate.alt} onClick={() => setIndex(n)}>
              {n + 1}
            </button>
          ))}
        </div>
        <div className={w.wrap} role="group" aria-label="Picture shape">
          {(Object.keys(SHAPES) as Shape[]).map((name) => (
            <button key={name} type="button" className="button secondary" aria-pressed={name === shape} onClick={() => setShape(name)}>
              {SHAPES[name].label}
            </button>
          ))}
        </div>
      </div>
      {source ? (
        // The operator CSP accepts this in-memory copy.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={source.url} alt={picture.alt} width={width} height={height} />
      ) : (
        <p role="status" className={w.empty}>
          {source === null ? "This picture couldn’t be prepared. Choose another or try again." : "Preparing the picture…"}
        </p>
      )}
      <p className={w.empty}>
        {width} × {height}. <strong>Description for people who can’t see it:</strong> {picture.alt}
      </p>
      <div className={w.wrap}>
        <button type="button" className="button secondary" disabled={!source} onClick={download}>
          Download the picture
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={() =>
            navigator.clipboard.writeText(picture.alt).then(
              () => setNote("Description copied. Paste it where the site asks for alt text."),
              () => setNote("This browser blocked copying. Select the description and copy it."),
            )
          }
        >
          Copy the description
        </button>
      </div>
      <p role="status" className={w.message}>
        {note}
      </p>
    </details>
  );
}

function Preview({ words, item, url, phone }: { words: Words; item: Postable; url: string; phone: boolean }) {
  const link = postLink(url, words.channel, words.tracked);
  const card = (
    <span className={s.card}>
      {/* The same picture the page gives to other sites. */}
      {item.poster ? (
        <OperatorImage asset={{ id: item.poster, alt: "" }} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.image} alt="" />
      )}
      <strong>{item.title}</strong>
      <small>{new URL(url).host}</small>
    </span>
  );
  return (
    <figure className={s.preview} data-phone={phone} aria-label={"Preview for " + CHANNELS[words.channel]}>
      {words.parts.map((text, index) => (
        <div key={index} className={s.bubble} data-reply={index > 0}>
          <span className={s.who}>
            <b>Cryptic Design</b> {index > 0 && <small>{partName(words.channel, index)}</small>}
          </span>
          <p>
            {(text || (hasLink(words, index) ? "" : "Write something first.")).split(/((?:^|\s)[#@][\p{L}\p{N}_]+)/u).map((piece, n) => (/^\s?[#@]/.test(piece) ? <mark key={n}>{piece}</mark> : piece))}
          </p>
          {hasLink(words, index) && words.channel === "facebook" && <p className={s.address}>{link}</p>}
          {hasLink(words, index) && card}
        </div>
      ))}
      <figcaption>A close guide. {CHANNELS[words.channel]} builds the card from the page, so it can look a little different.</figcaption>
    </figure>
  );
}

export default function PostEditor({ item, plans, pictures, origin, channel: opened, busy, canPublish, request, send, close, report }: {
  item: Postable;
  /** Every prepared post, to catch repeats. */
  plans: Plan[];
  pictures: Picture[];
  origin: string;
  channel: Channel;
  busy: boolean;
  canPublish: boolean;
  request: Request;
  send: Send;
  close: () => void;
  report: (text: string) => void;
}) {
  const url = origin + item.path;
  const [channel, setChannel] = useState<Channel>(opened);
  const mine = (key: Channel) => plans.find((plan) => plan.channel === key && plan.status !== "posted" && (plan.itemId ?? plan.release) === item.id);
  const plan = mine(channel);
  const fresh = (key: Channel): Words => ({ channel: key, parts: [suggestPost(key, item, url)], linkLast: false, tracked: false });
  const [edits, setEdits] = useState<Partial<Record<Channel, Words>>>({});
  const words: Words = edits[channel] ?? plan ?? fresh(channel);
  const [state, setState] = useState<PageState>("checking");
  const [saving, setSaving] = useState<"" | "saving" | "failed">("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [phone, setPhone] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const areas = useRef<(HTMLTextAreaElement | null)[]>([]);
  // One ID for a new post, so a retry never makes a second one.
  const ids = useRef<Partial<Record<Channel, string>>>({});
  const running = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef({ edits, plans });
  latest.current = { edits, plans };
  // A save can finish before the page redraws, so remember its answer too.
  const answered = useRef<Partial<Record<Channel, Plan>>>({});
  const newest = useCallback(
    (key: Channel) => {
      const listed = latest.current.plans.find((candidate) => candidate.channel === key && candidate.status !== "posted" && (candidate.itemId ?? candidate.release) === item.id);
      const reply = answered.current[key];
      return reply && (!listed || (reply.id === listed.id && reply.version > listed.version)) ? reply : listed;
    },
    [item.id],
  );

  const name = CHANNELS[channel];
  const locked = plan?.status === "approved";
  const checks = postChecks(words, url, plans);
  const stops = checks.filter((check) => check.stop);
  const dirty = Boolean(edits[channel]) && !(plan && same(plan, words));
  const ready = locked && !plan.changed && plan.live && state === "live" && !stops.length;

  const check = useCallback(async () => {
    setState("checking");
    try {
      setState((await request<{ page: PageState }>({ action: "page", slug: item.slug })).page);
    } catch {
      setState("unknown");
    }
  }, [item.slug, request]);
  useEffect(() => {
    heading.current?.focus();
    void check();
  }, [check]);

  const store = useCallback(
    (key: Channel, plannedAt?: string | null) => {
      // One save at a time, always with the newest words.
      const next = running.current.then(async () => {
        const now = latest.current.edits;
        const current = newest(key);
        const text = now[key] ?? current ?? { channel: key, parts: [suggestPost(key, item, url)], linkLast: false, tracked: false };
        setSaving("saving");
        try {
          const saved = await send({
            action: "plan_save",
            id: current?.id ?? (ids.current[key] ??= crypto.randomUUID()),
            version: current?.version ?? 0,
            ...(!current && (item.kind === "release" ? { release: item.id } : { item: item.id })),
            channel: key,
            parts: text.parts,
            linkLast: text.linkLast,
            tracked: text.tracked,
            plannedAt: plannedAt === undefined ? (current?.plannedAt ? new Date(current.plannedAt).toISOString() : null) : plannedAt,
          });
          answered.current[key] = saved;
          setSaving("");
          setError("");
          return saved;
        } catch (cause) {
          setSaving("failed");
          setError(cause instanceof Error ? cause.message : "Not saved. Try again.");
          throw cause;
        }
      });
      running.current = next.catch(() => {});
      return next;
    },
    [item, newest, send, url],
  );
  // Words save themselves a moment after the last change.
  useEffect(() => {
    if (!dirty || locked) return;
    const timer = setTimeout(() => void store(channel).catch(() => {}), 1200);
    return () => clearTimeout(timer);
  }, [channel, dirty, locked, store, words]);

  function change(next: Partial<Words>) {
    setEdits((now) => ({ ...now, [channel]: { channel, parts: words.parts, linkLast: words.linkLast, tracked: words.tracked, ...next } }));
    setNote("");
    setConfirming(false);
  }
  async function act(action: string, fields: object, done: string) {
    setError("");
    setNote("");
    try {
      if (dirty && !locked) await store(channel);
      else await running.current;
      // Words nobody changed yet still need saving before they can be approved.
      const base = newest(channel) ?? (await store(channel));
      if (!base) throw Error("Not saved. Try again.");
      answered.current[channel] = await send({ action, id: base.id, version: base.version, ...fields });
      if (action !== "plan_time") setEdits((now) => ({ ...now, [channel]: undefined }));
      setNote(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not saved. Try again.");
      throw cause;
    }
  }
  async function plannedFor(local: string) {
    const at = local ? fromStudioTime(local) : null;
    if (local && !at) return;
    const done = at ? "Planned for " + showTime(at) + ", Austin time." : "The time is cleared.";
    await (locked ? act("plan_time", { plannedAt: at }, done) : store(channel, at).then(() => setNote(done))).catch(() => {});
  }
  async function copy(index: number) {
    try {
      await navigator.clipboard.writeText(partText(words, index, url));
      setNote(index ? "Copied. Paste it as " + (channel === "x" ? "a reply." : "the first comment.") : "Copied. Paste it into a new " + name + " post.");
    } catch {
      setNote("This browser blocked copying. Select the text in the preview and copy it.");
    }
  }
  function shortcut(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key === "s") {
      event.preventDefault();
      if (dirty && !locked) void store(channel).catch(() => {});
    }
  }
  const setPart = (index: number, text: string) => change({ parts: words.parts.map((part, n) => (n === index ? text : part)) });

  return (
    <section className={w.panel + " " + s.editor} aria-labelledby="post-editor" onKeyDown={shortcut}>
      <div className={w.recordTitle}>
        <h2 id="post-editor" tabIndex={-1} ref={heading}>
          Post “{item.title}”
        </h2>
        <button
          className="button secondary"
          onClick={() => {
            if (dirty && !locked) void store(channel).catch(() => {});
            close();
          }}
        >
          Close this post
        </button>
      </div>
      <div className={w.recordTitle}>
        <div className={w.wrap} role="group" aria-label="Where to post">
          {channels.map((key) => (
            <button
              key={key}
              className="button secondary"
              aria-pressed={channel === key}
              onClick={() => {
                if (dirty && !locked) void store(channel).catch(() => {});
                setChannel(key);
                setAddress("");
                setNote("");
                setError("");
                setConfirming(false);
              }}
            >
              {CHANNELS[key]}
            </button>
          ))}
        </div>
        <p role="status" className={s.saved}>
          <span className="account-status-label" data-state={locked && !plan.changed ? "open" : "attention"}>
            {locked ? (plan.changed ? "Approve again" : "Approved") : "Draft"}
          </span>{" "}
          <span>{saving === "saving" ? "Saving…" : saving === "failed" ? "Not saved" : dirty ? "Saves in a moment" : plan ? "Saved" : "Not started"}</span>
        </p>
      </div>
      {error && (
        <p role="alert" className={w.error}>
          {error}
        </p>
      )}
      {locked && plan.changed && (
        <p className={s.warning}>The story changed after you approved these words. Read them again, choose Edit again, then approve.</p>
      )}
      <div className={s.columns}>
        <div className={s.write}>
          {words.parts.map((text, index) => {
            const length = partLength(words, index, url);
            const limit = POST_LIMITS[channel];
            const label = index ? partName(channel, index) + " for " + name : "Post text for " + name;
            return (
              <div key={index} className={s.part}>
                <label>
                  {label}
                  <textarea
                    ref={(node) => {
                      areas.current[index] = node;
                    }}
                    rows={index ? 4 : 7}
                    value={text}
                    readOnly={locked}
                    aria-describedby={"post-length-" + index}
                    onChange={(event) => setPart(index, event.target.value)}
                  />
                </label>
                <span className={s.meter} data-over={length > limit} aria-hidden="true">
                  <i style={{ width: Math.min(100, (length / limit) * 100) + "%" }} />
                </span>
                <div className={w.recordTitle}>
                  <p id={"post-length-" + index} className={length > limit ? w.error : w.empty}>
                    {length} of {limit} characters{hasLink(words, index) && ", including the link"}
                    {length > limit && ". Shorten the text to continue."}
                  </p>
                  {index > 0 && !locked && (
                    <button
                      type="button"
                      className={w.link}
                      onClick={() => {
                        const parts = words.parts.filter((_, n) => n !== index);
                        change({ parts, linkLast: words.linkLast && parts.length > 1 });
                        areas.current[index - 1]?.focus();
                      }}
                    >
                      Remove {partName(channel, index).toLowerCase()}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {!locked && (
            <div className={w.wrap}>
              {words.parts.length < MAX_PARTS[channel] && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    change({ parts: [...words.parts, ""] });
                    setTimeout(() => areas.current[words.parts.length]?.focus());
                  }}
                >
                  {channel === "x" ? "Add a reply" : "Add a first comment"}
                </button>
              )}
              <button type="button" className="button secondary" onClick={() => change({ parts: [suggestPost(channel, item, url)], linkLast: false })}>
                Start over from the story
              </button>
            </div>
          )}
          <fieldset className={s.options} disabled={locked}>
            <legend>Link</legend>
            {words.parts.length > 1 && (
              <label>
                <input type="checkbox" checked={words.linkLast} onChange={(event) => change({ linkLast: event.target.checked })} />
                Put the link in {channel === "x" ? "the last reply" : "the first comment"}
              </label>
            )}
            <label>
              <input type="checkbox" checked={words.tracked} onChange={(event) => change({ tracked: event.target.checked })} />
              Count visits from this post
            </label>
          </fieldset>
          <details>
            <summary>Read the public text</summary>
            <p className={w.reason}>{item.publicText}</p>
          </details>
          {item.note && (
            <p className={w.empty}>
              <strong>Review note:</strong> {item.note}
            </p>
          )}
        </div>
        <div className={s.side}>
          <div className={w.wrap} role="group" aria-label="Preview size">
            <button type="button" className="button secondary" aria-pressed={!phone} onClick={() => setPhone(false)}>
              Desktop
            </button>
            <button type="button" className="button secondary" aria-pressed={phone} onClick={() => setPhone(true)}>
              Phone
            </button>
          </div>
          <Preview words={words} item={item} url={url} phone={phone} />
        </div>
      </div>
      {pictures.length > 0 && <PostPictures key={item.id} item={item} pictures={pictures} />}
      <ol className={s.steps}>
        <li data-done={locked && !plan.changed}>
          <h3>Check and approve</h3>
          {checks.length ? (
            <ul className={s.checks}>
              {checks.map((entry) => (
                <li key={entry.text} data-stop={entry.stop}>
                  <b>{entry.stop ? "Fix" : "Tip"}</b> {entry.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className={w.empty}>The words fit, nothing is left unfinished and they aren’t a repeat.</p>
          )}
          <div className={w.wrap}>
            {canPublish &&
              (locked ? (
                <button className="button secondary" disabled={busy} onClick={() => void act("plan_reopen", {}, "You can edit the words again.").catch(() => {})}>
                  Edit again
                </button>
              ) : (
                <button
                  className="button home-primary-cta"
                  disabled={busy || stops.length > 0 || saving === "saving"}
                  onClick={() => void act("plan_approve", {}, "Approved. These exact words are locked.").catch(() => {})}
                >
                  Approve these words
                </button>
              ))}
            {plan &&
              (canPublish || !locked) &&
              (confirming ? (
                <>
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() =>
                      void act("plan_discard", {}, "").then(
                        () => {
                          report("Discarded the " + name + " post.");
                          close();
                        },
                        () => {},
                      )
                    }
                  >
                    Yes, discard this post
                  </button>
                  <button className="button secondary" onClick={() => setConfirming(false)}>
                    Keep it
                  </button>
                </>
              ) : (
                <button className="button secondary" onClick={() => setConfirming(true)}>
                  Discard this post
                </button>
              ))}
          </div>
        </li>
        <li data-done={Boolean(plan?.plannedAt)}>
          <h3>Choose a time</h3>
          <div className={s.time}>
            <label>
              Day and time in Austin
              <input
                key={channel + (plan?.plannedAt ?? "")}
                type="datetime-local"
                defaultValue={plan?.plannedAt ? studioTime(plan.plannedAt) : ""}
                disabled={busy || (locked && !canPublish)}
                onBlur={(event) => {
                  if (event.target.value !== (plan?.plannedAt ? studioTime(plan.plannedAt) : "")) void plannedFor(event.target.value);
                }}
              />
            </label>
            {plan?.plannedAt && (
              <button type="button" className="button secondary" disabled={busy || (locked && !canPublish)} onClick={() => void plannedFor("")}>
                Clear the time
              </button>
            )}
          </div>
          <p className={w.empty}>This is a reminder for you. Nothing posts by itself.</p>
        </li>
        <li>
          <h3>Post it yourself</h3>
          <div className={w.recordTitle}>
            <p role="status" className={w.empty}>
              {state === "checking"
                ? "Checking whether visitors can open the page…"
                : state === "live"
                  ? "Visitors can open this page."
                  : state === "missing"
                    ? "This page isn’t on the live site yet, so the link would lead nowhere. Posting unlocks when the page is live."
                    : "The live page couldn’t be checked. Check your connection and try again."}
              {state === "live" && !locked && " Approve the words to unlock posting."}
            </p>
            <span className="account-status-label" data-state={state === "live" ? "open" : state === "missing" ? "closed" : "attention"}>
              {state === "checking" ? "Checking" : state === "live" ? "Page is live" : state === "missing" ? "Page is not live" : "Not checked"}
            </span>
          </div>
          <div className={w.wrap}>
            {channel === "x" &&
              (ready ? (
                <a className="button home-primary-cta" href={xPart(words, 0, url)} target="_blank" rel="noopener noreferrer">
                  Open X with this post
                </a>
              ) : (
                <button className="button home-primary-cta" disabled>
                  Open X with this post
                </button>
              ))}
            {channel === "facebook" && (
              <button className="button home-primary-cta" disabled={!ready} onClick={() => void copy(0)}>
                Copy the post
              </button>
            )}
            {channel === "facebook" && words.parts.length > 1 && (
              <button className="button secondary" disabled={!ready} onClick={() => void copy(1)}>
                Copy the first comment
              </button>
            )}
            {channel === "facebook" && ready && (
              <a className="button secondary" href="https://www.facebook.com/" target="_blank" rel="noopener noreferrer">
                Open Facebook
              </a>
            )}
            {state !== "live" && state !== "checking" && (
              <button className="button secondary" onClick={() => void check()}>
                Check the page again
              </button>
            )}
          </div>
          {channel === "x" && words.parts.length > 1 && <p className={w.empty}>Post this one first. After you save its link, each reply opens under it.</p>}
          {ready && (
            <form
              className={w.saveLink}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!postAddress(channel, address)) {
                  setError(
                    channel === "x"
                      ? "Paste the link to your X post. It looks like x.com/yourname/status/ and a number."
                      : "Paste the link to your Facebook post. Click the post’s date to get it.",
                  );
                  return;
                }
                void act("plan_posted", { url: address }, "").then(
                  () => {
                    report("Post link saved.");
                    close();
                  },
                  () => {},
                );
              }}
            >
              <label>
                Link to your {name} post
                <input type="url" value={address} maxLength={500} aria-describedby="save-link-help" onChange={(event) => setAddress(event.target.value)} />
              </label>
              <button className="button secondary" disabled={busy || !address.trim()}>
                Save the post link
              </button>
              <p id="save-link-help" className={w.empty}>
                After you post, paste its link here so there is a record.
              </p>
            </form>
          )}
        </li>
      </ol>
      <p role="status" className={w.message}>
        {note}
      </p>
    </section>
  );
}
