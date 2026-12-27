"use client";

import { useCallback, useEffect, useState } from "react";
import { fileSize } from "@/lib/creator-library";
import { clock, type VideoRecord } from "@/lib/video";
import type { Job, Waiting } from "@/lib/video-prep";
import s from "./workspace.module.css";

type Request = <T>(params: Record<string, string>, body?: object) => Promise<T>;
export type Videos = { inbox: string | null; converter: boolean; storage: boolean; waiting: Waiting[]; job: Job | null; videos: VideoRecord[] };
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "Please try again.");
const running = (job: Job | null | undefined) => Boolean(job && ["checking", "converting", "saving"].includes(job.step));
const steps: Record<Job["step"], string> = {
  checking: "Checking the files",
  converting: "Making the quality levels",
  saving: "Saving to both media stores",
  done: "Ready",
  failed: "Not prepared",
  stopped: "Stopped",
};

/** Turns finished videos into files our own player can use. The originals stay where they are. */
export default function StudioVideos({ request }: { request: Request }) {
  const [data, setData] = useState<Videos>();
  const [chosen, setChosen] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await request<Videos>({ action: "videos" }));
      setError("");
    } catch (cause) {
      setError(message(cause));
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);
  const active = running(data?.job);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [active, load]);

  async function change(body: object, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      setData(await request<Videos>({}, { ...body, requestId: crypto.randomUUID() }));
      setNote(done);
      setChosen(undefined);
      setRemoving(undefined);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const job = data?.job;
  const blocked = !data?.storage ? "Set up both media stores first. Connections shows their status." : !data.converter ? "Install FFmpeg on this computer first. It makes the quality levels." : "";
  return (
    <section className={s.panel} aria-label="Studio videos">
      <h2>Studio videos</h2>
      <p className={s.empty}>
        Prepared videos play from your own storage, in your own player. Each one can be up to 2 hours long and needs captions.
      </p>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div role="status" className={s.message}>
        {note}
      </div>
      {!data ? (
        <p className={s.empty}>{error ? "Studio videos are unavailable." : "Loading studio videos…"}</p>
      ) : (
        <>
          {job && (
            <ul className={s.records}>
              <li>
                <div className={s.recordTitle}>
                  <div>
                    <h3>{job.title}</h3>
                    <p>
                      {job.error ?? job.note ?? (job.step === "stopped" ? "Nothing was saved. The original file wasn’t changed." : steps[job.step] + (active ? `: ${job.percent}%` : ""))}
                    </p>
                  </div>
                  <span className="account-status-label" data-state={job.step === "done" ? "open" : job.step === "failed" ? "closed" : active ? "attention" : undefined}>
                    {active ? "In progress" : steps[job.step]}
                  </span>
                </div>
                {active && (
                  <>
                    <progress className={s.progress} max={100} value={job.percent} aria-label={"Preparing " + job.title} />
                    <p className={s.empty}>You can leave this page. Keep this computer awake and the local site running.</p>
                    <div className={s.wrap}>
                      <button className="button secondary" disabled={busy} onClick={() => void change({ action: "video_stop" }, "Stopping. Nothing from this video is kept.")}>
                        Stop preparing
                      </button>
                    </div>
                  </>
                )}
              </li>
            </ul>
          )}
          <h3>Files to prepare ({data.waiting.length})</h3>
          {data.inbox && (
            <p className={s.empty}>
              Put each video in this folder, with a captions file (.vtt or .srt) that has the same name. A picture with that name becomes the
              preview picture. Folder: <code className={s.path}>{data.inbox}</code>
            </p>
          )}
          {blocked && <p className={s.empty}>{blocked}</p>}
          <ul className={s.records}>
            {data.waiting.map((file) => (
              <li key={file.name}>
                <div className={s.recordTitle}>
                  <div>
                    <h4>{file.name}</h4>
                    <p>
                      {fileSize(file.bytes)} · {file.captions ? "Captions: " + file.captions : "Captions are missing"} ·{" "}
                      {file.picture ? "Picture: " + file.picture : "Picture: a frame from the video"}
                    </p>
                  </div>
                  <button
                    className="button secondary"
                    disabled={busy || active || Boolean(blocked) || !file.captions}
                    aria-expanded={chosen === file.name}
                    aria-label={"Prepare " + file.name}
                    onClick={() => setChosen(chosen === file.name ? undefined : file.name)}
                  >
                    Prepare video
                  </button>
                </div>
                {chosen === file.name && (
                  <form
                    className={s.stack}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const value = (name: string) => String(form.get(name) ?? "").trim();
                      void change(
                        { action: "video_prepare", file: file.name, title: value("title"), description: value("description"), credit: value("credit"), viewers: value("viewers") },
                        "Preparing the video. A long one can take an hour or more.",
                      );
                    }}
                  >
                    <label>
                      Title
                      <input name="title" maxLength={200} required autoFocus />
                    </label>
                    <label>
                      Description, for people who can’t see it
                      <textarea name="description" rows={3} maxLength={500} required />
                    </label>
                    <label>
                      Credit
                      <input name="credit" maxLength={200} required defaultValue="Cryptic Design" />
                    </label>
                    <label>
                      Who can watch
                      <select name="viewers" required defaultValue="">
                        <option value="" disabled>
                          Choose who can watch
                        </option>
                        <option value="public">Everyone</option>
                        <option value="members">Only people with access</option>
                      </select>
                    </label>
                    <p className={s.empty}>This can’t be changed later. To change it, prepare the video again.</p>
                    <div className={s.wrap}>
                      <button className="button home-primary-cta" disabled={busy}>
                        Start preparing
                      </button>
                      <button type="button" className="button secondary" onClick={() => setChosen(undefined)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
          <h3>Ready for stories ({data.videos.length})</h3>
          {data.videos.length ? (
            <ul className={s.records}>
              {data.videos.map((video) => (
                <li key={video.id}>
                  <div className={s.recordTitle}>
                    <div>
                      <h4>{video.title}</h4>
                      <p>
                        {clock(video.seconds)} · {video.heights.map((h) => h + "p").join(", ")} · {fileSize(video.bytes)} · {video.credit}
                      </p>
                    </div>
                    <span className="account-status-label">{video.viewers === "public" ? "Everyone" : "Only with access"}</span>
                  </div>
                  {removing === video.id ? (
                    <div className={s.wrap}>
                      <p>Delete these files from both media stores? This can’t be undone. Your original file stays.</p>
                      <button className="button home-primary-cta" disabled={busy} onClick={() => void change({ action: "video_remove", id: video.id }, "The video was deleted from both media stores.")}>
                        Delete video
                      </button>
                      <button className="button secondary" onClick={() => setRemoving(undefined)}>
                        Keep video
                      </button>
                    </div>
                  ) : (
                    <div className={s.wrap}>
                      <button className="button secondary" disabled={busy || active} aria-label={"Delete " + video.title} onClick={() => setRemoving(video.id)}>
                        Delete video
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.empty}>No videos are ready yet. When one is, add it to a story under Media.</p>
          )}
        </>
      )}
    </section>
  );
}
