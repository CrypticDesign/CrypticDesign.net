"use client";

import { useCallback, useEffect, useState } from "react";
import { AUDIENCES, libraryMedia, libraryMediaId, mediaInfo, mediaMark, type Media } from "@/lib/editorial";
import { detailIssues, KINDS, storyKinds, type Asset, type CreatorLibrary } from "@/lib/creator-library";
import form from "@/app/internal/account-administration/master-control/composer.module.css";
import { readLibrary } from "./library-client";
import s from "./creator-workspace.module.css";

const title = (value: string) => value[0].toUpperCase() + value.slice(1);

/** Adds the creator's own images, audio and video to a story, one exact version at a time. */
export function StoryAssets({ media, variants, audience, disabled, onChange, onPlace, onRemove, onUnfinished }: {
  media: Media[];
  variants: Record<string, string>;
  audience: string;
  disabled: boolean;
  onChange: (media: Media[]) => void;
  onPlace: (index: number) => void;
  onRemove: (id: string) => void;
  /** Names the first asset that still needs details, or null. */
  onUnfinished: (title: string | null) => void;
}) {
  const [assets, setAssets] = useState<Asset[]>();
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    readLibrary<CreatorLibrary>()
      .then((library) => setAssets(library.assets.filter((asset) => storyKinds.includes(asset.kind))))
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const missing = (item: Media) => {
    const asset = assets?.find((candidate) => candidate.id === item.id.match(libraryMedia)?.[2]);
    if (!asset || libraryMediaId(asset.kind, asset.id, asset.current.number) !== item.id) return [];
    return ["private", "changes"].includes(asset.current.review) ? detailIssues(asset.kind, asset.current.details) : [];
  };
  const blocked = media.find((item) => missing(item).length);
  const blockedTitle = blocked
    ? (assets?.find((asset) => asset.id === blocked.id.match(libraryMedia)?.[2])?.current.details.title ?? "an asset")
    : null;
  useEffect(() => onUnfinished(blockedTitle), [blockedTitle, onUnfinished]);

  const used = new Set(media.map((item) => item.id.match(libraryMedia)?.[2]));
  const free = assets?.filter((asset) => !used.has(asset.id) && asset.current.review !== "declined") ?? [];
  const entry = (asset: Asset, level: string): Media => ({
    id: libraryMediaId(asset.kind, asset.id, asset.current.number),
    audience: level,
    alt: asset.current.details.description,
    credit: asset.current.details.credit,
    transcript: asset.current.details.transcript,
  });
  const change = (id: string, patch: Partial<Media>) =>
    onChange(media.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  return (
    <fieldset disabled={disabled}>
      <legend>Pictures, audio and video</legend>
      <small>Add work from your Assets. A line such as [Media 1] in your text shows that item there. Anything without a line shows after the text. If you submit the story, its assets go to the studio with it.</small>
      {media.map((item, index) => {
        const asset = assets?.find((candidate) => candidate.id === item.id.match(libraryMedia)?.[2]);
        const kind = mediaInfo(item.id)?.kind;
        const newer = asset && libraryMediaId(asset.kind, asset.id, asset.current.number) !== item.id;
        const unfinished = missing(item);
        return (
          <div className={form.media} key={item.id} role="group" aria-label={asset?.current.details.title || "Asset"}>
            {kind === "image" && (
              <div className={form.thumbnail}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={"/api/creator/library?media=" + encodeURIComponent(item.id)} alt="" loading="lazy" />
              </div>
            )}
            <strong>{mediaMark(index + 1)} {asset ? asset.current.details.title || asset.current.fileName : assets ? "Unavailable asset" : "Loading…"}</strong>
            <label>
              Show it in
              <select value={item.audience} onChange={(e) => change(item.id, { audience: e.target.value })}>
                {AUDIENCES.map((level) => (
                  <option key={level} value={level}>
                    {title(level)} section{variants[level] ? "" : " (not written yet)"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Description for people who can’t see or hear it
              <input value={item.alt} maxLength={500} onChange={(e) => change(item.id, { alt: e.target.value })} />
            </label>
            <label>
              Credit
              <input value={item.credit} maxLength={200} onChange={(e) => change(item.id, { credit: e.target.value })} />
            </label>
            {kind !== "image" && (
              <label>
                Transcript
                <textarea rows={3} value={item.transcript} maxLength={3000} onChange={(e) => change(item.id, { transcript: e.target.value })} />
              </label>
            )}
            {unfinished.length > 0 && (
              <p className={s.error}>Finish this asset’s details in Assets before you submit. {unfinished[0]}</p>
            )}
            <div className={form.buttons}>
              {newer && (
                <button
                  type="button"
                  onClick={() =>
                    onChange(media.map((m) => (m.id === item.id ? { ...item, id: entry(asset, item.audience).id } : m)))
                  }
                >
                  Use version {asset.current.number}
                </button>
              )}
              <button type="button" onClick={() => onPlace(index)}>
                Place at the cursor
              </button>
              <button type="button" onClick={() => onRemove(item.id)}>
                Remove from story
              </button>
            </div>
          </div>
        );
      })}
      {failed ? (
        <button type="button" onClick={load}>
          Load your assets again
        </button>
      ) : assets && !assets.length ? (
        <small>You have no images, audio or video yet. Add them on the Assets page.</small>
      ) : (
        media.length < 8 &&
        free.length > 0 && (
          <label>
            Add an asset
            <select
              value=""
              onChange={(e) => {
                const asset = free.find((candidate) => candidate.id === e.target.value);
                if (asset) onChange([...media, entry(asset, audience)]);
              }}
            >
              <option value="">Choose from your assets</option>
              {free.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.current.details.title || asset.current.fileName} · {KINDS[asset.kind]}
                </option>
              ))}
            </select>
          </label>
        )
      )}
    </fieldset>
  );
}
