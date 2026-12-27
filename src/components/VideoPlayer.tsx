"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type Hls from "hls.js";
import { clock } from "@/lib/video";
import s from "./video-player.module.css";

export type VideoSource = { playlist: string; poster: string; captions: string; transcript: string };
type State = "idle" | "loading" | "ready" | "waiting" | "failed";

const words: Record<State, string> = {
  idle: "",
  loading: "Loading the video…",
  ready: "",
  waiting: "Waiting for more video…",
  failed: "The video could not be played. Check your connection and try again.",
};
const placeKey = (id: string) => "cryptic:video-place:" + id;
function readPlace(id: string) {
  try {
    return Number(window.localStorage.getItem(placeKey(id))) || 0;
  } catch {
    return 0;
  }
}
function savePlace(id: string, seconds: number) {
  try {
    if (seconds) window.localStorage.setItem(placeKey(id), String(Math.floor(seconds)));
    else window.localStorage.removeItem(placeKey(id));
  } catch {
    // Private browsing can refuse storage. The video still plays from the start.
  }
}

/**
 * Plays our own files from our own storage. Nothing but the picture loads until someone presses play.
 * Each source is a full copy. If one stops answering, the next continues from the same moment.
 */
export default function VideoPlayer({ id, title, sources, headers, picture }: {
  id: string;
  title: string;
  sources: VideoSource[];
  /** Master Control's own request header and preview picture. The public site needs neither. */
  headers?: Record<string, string>;
  picture?: ReactNode;
}) {
  const extra = useRef(headers);
  const video = useRef<HTMLVideoElement>(null);
  const hls = useRef<Hls | null>(null);
  const attempt = useRef({ source: 0, tries: 0, at: 0, moved: 0 });
  const [state, setState] = useState<State>("idle");
  const [poster, setPoster] = useState(0);
  const [captions, setCaptions] = useState<string>();
  const [levels, setLevels] = useState<number[]>([]);
  const [level, setLevel] = useState(-1);
  const [resume, setResume] = useState(0);
  const [transcript, setTranscript] = useState<string>();

  useEffect(() => setResume(readPlace(id)), [id]);
  useEffect(() => () => hls.current?.destroy(), []);
  useEffect(() => () => void (captions && URL.revokeObjectURL(captions)), [captions]);

  const readText = useCallback(
    async (file: "captions" | "transcript") => {
      for (const source of sources) {
        const response = await fetch(source[file], { credentials: "same-origin", headers: extra.current }).catch(() => null);
        if (response?.ok) return response.text();
      }
      return null;
    },
    [sources],
  );

  const load = useCallback(
    async (index: number, at: number, play: boolean) => {
      const element = video.current;
      if (!element) return;
      hls.current?.destroy();
      hls.current = null;
      setState("loading");
      attempt.current.source = index;
      attempt.current.at = at;
      const address = sources[index].playlist;
      const failed = () => {
        const now = attempt.current;
        const place = element.currentTime || now.at;
        // A copy that played on for a minute has earned a fresh set of tries.
        if (place > now.moved + 60) now.tries = 0;
        now.moved = place;
        if (++now.tries > sources.length * 2) {
          now.at = place;
          hls.current?.destroy();
          hls.current = null;
          return setState("failed");
        }
        // Someone who paused stays paused.
        void load((index + 1) % sources.length, place, !element.paused || element.currentTime === 0);
      };
      const { default: Player } = await import("hls.js");
      if (video.current !== element) return;
      if (Player.isSupported()) {
        const once = { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 20000, timeoutRetry: null, errorRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 1000 } };
        const player = new Player({
          startPosition: at || -1,
          ...(extra.current && {
            enableWorker: false,
            xhrSetup: (request: XMLHttpRequest) => Object.entries(extra.current!).forEach(([name, value]) => request.setRequestHeader(name, value)),
          }),
          // A 90-minute video must not fill a phone's memory.
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          backBufferLength: 30,
          // Phones save data by matching the picture size. Larger screens stay sharp when someone goes full screen.
          capLevelToPlayerSize: window.innerWidth < 900,
          // Start near the best quality. Short clips would otherwise end before it improves. A slow connection still steps down.
          abrEwmaDefaultEstimate: 5_000_000,
          manifestLoadPolicy: { default: once },
          playlistLoadPolicy: { default: once },
          fragLoadPolicy: { default: { ...once, maxLoadTimeMs: 60000 } },
        });
        hls.current = player;
        player.on(Player.Events.MANIFEST_PARSED, () => setLevels(player.levels.map((l) => Math.min(l.height, l.width))));
        player.on(Player.Events.ERROR, (_, data) => {
          if (!data.fatal || hls.current !== player) return;
          if (data.type === Player.ErrorTypes.MEDIA_ERROR && attempt.current.tries === 0) {
            attempt.current.tries = 1;
            return player.recoverMediaError();
          }
          failed();
        });
        player.loadSource(address);
        player.attachMedia(element);
      } else if (element.canPlayType("application/vnd.apple.mpegurl")) {
        element.onerror = failed;
        element.src = address;
        if (at) element.addEventListener("loadedmetadata", () => (element.currentTime = at), { once: true });
      } else return setState("failed");
      if (!play) return setState("ready");
      // A browser may refuse, or a switch to the next source may cancel this start. Neither is a fault.
      element.play().catch(() => {});
    },
    [sources],
  );

  function start(at: number) {
    attempt.current = { source: 0, tries: 0, at, moved: at };
    void readText("captions").then((text) => text && setCaptions(URL.createObjectURL(new Blob([text], { type: "text/vtt" }))));
    // Played from the button press, so phones allow sound.
    void load(0, at, true).then(() => video.current?.focus());
  }

  const started = state !== "idle" && state !== "failed";
  return (
    <div className={s.player}>
      <div className={s.frame}>
        <video
          ref={video}
          controls={started}
          playsInline
          preload="none"
          aria-label={title}
          hidden={!started}
          onPlaying={() => setState("ready")}
          onWaiting={() => setState((now) => (now === "ready" ? "waiting" : now))}
          onCanPlay={() => setState((now) => (now === "idle" || now === "failed" ? now : "ready"))}
          onPlay={() => window.dispatchEvent(new Event("cryptic:video-play"))}
          onTimeUpdate={(event) => {
            const { currentTime, duration } = event.currentTarget;
            if (currentTime > 30 && currentTime < duration - 30) savePlace(id, currentTime);
          }}
          onEnded={() => savePlace(id, 0)}
        >
          {captions && <track kind="captions" srcLang="en" label="English" src={captions} default />}
        </video>
        {!started && (
          <>
            {picture}
            {!picture && poster < sources.length && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={sources[poster].poster} alt="" loading="lazy" onError={() => setPoster(poster + 1)} />
            )}
            <div className={s.start}>
              {state === "failed" ? (
                <button type="button" className="button" onClick={() => start(attempt.current.at)}>
                  Try the video again
                </button>
              ) : (
                <>
                  <button type="button" className="button" onClick={() => start(resume)}>
                    {resume ? "Continue from " + clock(resume) : "Watch video"}
                  </button>
                  {resume > 0 && (
                    <button type="button" className="button secondary" onClick={() => start(0)}>
                      Watch from the start
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
      <p className={s.status} role="status">
        {words[state]}
      </p>
      {started && levels.length > 1 && (
        <label className={s.quality}>
          Quality
          <select
            value={level}
            onChange={(event) => {
              const next = Number(event.target.value);
              setLevel(next);
              if (hls.current) hls.current.nextLevel = next;
            }}
          >
            <option value={-1}>Automatic</option>
            {levels
              .map((height, index) => (
                <option key={height} value={index}>
                  {height}p
                </option>
              ))
              .reverse()}
          </select>
        </label>
      )}
      <details
        onToggle={(event) => {
          if (event.currentTarget.open && !transcript) void readText("transcript").then((text) => setTranscript(text ?? "The transcript is unavailable. Try again later."));
        }}
      >
        <summary>Transcript</summary>
        <p className={s.transcript} tabIndex={0} role="region" aria-label={"Transcript of " + title}>
          {transcript ?? "Loading the transcript…"}
        </p>
      </details>
    </div>
  );
}
