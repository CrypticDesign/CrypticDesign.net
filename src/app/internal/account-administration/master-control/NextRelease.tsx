"use client";

import { useCallback, useEffect, useState } from "react";
import type { Social } from "@/lib/social";
import s from "./workspace.module.css";

type Request = <T>(params: Record<string, string>, body?: object) => Promise<T>;
type Exported = { slug: string; title: string; revision: number };
type Shown = { stories: Exported[]; online: boolean };
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "Please try again.");

/** Puts public stories on the live site and takes them down. With test stores, only the copy on this computer changes. */
export default function NextRelease({ request, grants }: { request: Request; grants: Record<string, string[]> }) {
  const [stories, setStories] = useState<Social["items"]>();
  const [exported, setExported] = useState<Exported[]>([]);
  const [online, setOnline] = useState(false);
  const [asking, setAsking] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const social = await request<Social>({ action: "social" });
      const shown = await request<Shown>({ action: "exports" });
      setExported(shown.stories);
      setOnline(shown.online);
      setStories(social.items.filter((item) => item.kind === "story"));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(body: object, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    setAsking("");
    try {
      const shown = await request<Shown>({}, { ...body, requestId: crypto.randomUUID() });
      setExported(shown.stories);
      setOnline(shown.online);
      setNote(done);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const where = online ? "crypticdesign.net" : "the practice copy on this computer";
  const gone = exported.filter((item) => !stories?.some((story) => story.slug === item.slug));
  const canPublish = (property: string | null) => Boolean(property && grants[property]?.includes("publish"));
  const remove = (item: Exported) => (
    <button
      className="button secondary"
      disabled={busy}
      aria-label={`Take down ${item.title}`}
      onClick={() => void change({ action: "unexport", slug: item.slug }, `Taken down from ${where}. Visitors stop seeing it in about a minute.`)}
    >
      Take down
    </button>
  );
  return (
    <section className={s.panel}>
      <h2>Stories on the live site</h2>
      <p className={s.empty}>
        {online
          ? "Publishing puts a story’s public part on crypticdesign.net in about a minute. You can take it down here at any time."
          : "This computer is using test stores, so publishing here changes only the practice copy. The live site stays as it is."}
      </p>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div role="status" className={s.message}>
        {note}
      </div>
      {!stories ? (
        busy ? (
          <p className={s.empty}>Loading stories…</p>
        ) : (
          <button className="button secondary" onClick={() => void load()}>
            Load stories again
          </button>
        )
      ) : stories.length || gone.length ? (
        <ul className={s.records}>
          {stories.map((story) => {
            const current = exported.find((item) => item.slug === story.slug);
            const old = current && current.revision !== story.revision;
            return (
              <li key={story.id}>
                <div className={s.recordTitle}>
                  <div>
                    <h3>{story.title}</h3>
                    <p>{story.summary}</p>
                  </div>
                  <span className="account-status-label" data-state={!current ? undefined : old ? "attention" : "open"}>
                    {!current ? "Not on the site" : old ? "Older version on the site" : "On the site"}
                  </span>
                </div>
                {canPublish(story.property) && (
                  <div className={s.wrap}>
                    {(!current || old) &&
                      (asking === story.id ? (
                        <>
                          <p>Show this story to everyone on {where}?</p>
                          <button
                            className="button"
                            disabled={busy}
                            onClick={() => void change({ action: "export", id: story.id }, `Published to ${where}. Visitors see it in about a minute.`)}
                          >
                            Publish now
                          </button>
                          <button className="button secondary" disabled={busy} onClick={() => setAsking("")}>
                            Keep it off the site
                          </button>
                        </>
                      ) : (
                        <button
                          className="button secondary"
                          disabled={busy}
                          aria-label={`${old ? "Update" : "Publish"} ${story.title} on the site`}
                          onClick={() => setAsking(story.id)}
                        >
                          {old ? "Update on the site" : "Publish to the site"}
                        </button>
                      ))}
                    {current && remove(current)}
                  </div>
                )}
              </li>
            );
          })}
          {gone.map((item) => (
            <li key={item.slug}>
              <div className={s.recordTitle}>
                <div>
                  <h3>{item.title}</h3>
                  <p>This story is no longer published in Master Control, but visitors can still read it. Take it down.</p>
                </div>
                <span className="account-status-label" data-state="attention">
                  Needs taking down
                </span>
              </div>
              {remove(item)}
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.empty}>No published story has a Public section yet.</p>
      )}
    </section>
  );
}
