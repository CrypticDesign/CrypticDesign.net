"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  articlePath,
  leadMedia,
  mediaInfo,
  DESTINATIONS,
  PROPERTIES,
  publishedDay,
  safeLink,
  slugPattern,
  type Article,
  type Block,
  type Media,
} from "@/lib/editorial";
import { getRelease, releaseDestination } from "@/lib/releases";
import type { PictureSize } from "@/lib/site-stories";
import { studioVideo, videoFolder } from "@/lib/video";
import VideoPlayer, { type VideoSource } from "./VideoPlayer";
import s from "./editorial-article.module.css";

/** `src` ships with the site. `file` is in public media storage, which has two full copies. */
type PublishedMedia = Media & { src?: string; file?: string; sizes?: PictureSize[] };
const mediaAddresses = [process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL, process.env.NEXT_PUBLIC_MEDIA_BACKUP_URL].filter((url): url is string => Boolean(url));

function videoSources(asset: PublishedMedia, article: PublishedArticle): VideoSource[] {
  const [, viewers, id] = asset.id.match(studioVideo)!;
  const files = (address: (file: string) => string) => ({
    playlist: address("master.m3u8"),
    poster: address("poster.webp"),
    captions: address("captions.vtt"),
    transcript: address("transcript.txt"),
  });
  if (viewers === "public") return mediaAddresses.map((base) => files((file) => `${base}/${videoFolder(id)}/${file}`));
  return ["primary", "backup"].map((store) =>
    files((file) => "/api/editorial/video?" + new URLSearchParams({ slug: article.slug, revision: String(article.revision), id: asset.id, store, file })),
  );
}

// Stories shipped with the site carry the address of each public file.
type PublishedArticle = Omit<Article, "sections"> & {
  sections: (Omit<Article["sections"][number], "media"> & { media: PublishedMedia[] })[];
} & { revision?: number; publishedAt?: string; lead?: PublishedMedia };

/** Address of a studio video in Master Control, which asks for its own header. */
const operatorHeaders = { "x-cry-operator-request": "1" };
const operatorVideo = (id: string, file: string) => "/api/operator/editorial?" + new URLSearchParams({ action: "video_file", id, file });

// One picture can appear on the card, in the story and beside its field. Fetch it once while any of them shows it.
const loading = new Map<string, { source: Promise<string>; users: number }>();
function operatorPicture(id: string) {
  const known = loading.get(id);
  if (known) return known;
  const source = (async () => {
    const result = await fetch(mediaInfo(id)?.viewers ? operatorVideo(id, "poster.webp") : "/api/operator/editorial?action=media&id=" + encodeURIComponent(id), {
      headers: operatorHeaders,
      credentials: "same-origin",
      cache: "no-store",
    });
    const blob = result.ok ? await result.blob() : null;
    if (!blob || !/^image\/(jpeg|png|webp)$/.test(blob.type)) throw Error("Unavailable");
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  })();
  const entry = { source, users: 0 };
  loading.set(id, entry);
  source.catch(() => loading.delete(id));
  return entry;
}

export function OperatorImage({ asset }: { asset: Pick<Media, "id" | "alt"> }) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let active = true;
    const entry = operatorPicture(asset.id);
    entry.users++;
    entry.source.then(
      (picture) => active && setSource(picture),
      () => active && setSource(""),
    );
    return () => {
      active = false;
      // Nothing protected stays in memory once no page shows it.
      if (--entry.users === 0 && loading.get(asset.id) === entry) loading.delete(asset.id);
    };
  }, [asset.id]);
  if (!source)
    return <p role="status">{source === "" ? "Protected image unavailable." : "Loading protected image…"}</p>;
  // The operator CSP accepts this in-memory data URL. Never route it through an image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={asset.alt} src={source} />;
}

function pictureAddress(asset: PublishedMedia, article: PublishedArticle, files?: string) {
  if (asset.src) return asset.src;
  if (asset.file) return mediaAddresses[0] + "/" + asset.file;
  return (
    mediaInfo(asset.id)?.src ||
    (files && files + encodeURIComponent(asset.id)) ||
    "/api/editorial/media?" + new URLSearchParams({ slug: article.slug, revision: String(article.revision), id: asset.id })
  );
}

/** Lets each device pick the smallest copy that still looks sharp. `shown` says how wide the picture is on screen. */
const pictureSizes = (asset: PublishedMedia, shown: string) =>
  asset.sizes?.length ? { srcSet: asset.sizes.map(({ file, width }) => `${mediaAddresses[0]}/${file} ${width}w`).join(", "), sizes: shown } : {};

/** The picture on a listing card. The headline beside it says what the story is, so it has no words of its own. */
function Lead({ asset, article, preview, files }: { asset: PublishedMedia; article: PublishedArticle; preview: boolean; files?: string }) {
  const info = mediaInfo(asset.id);
  if (!info) return null;
  if (preview && !files && (info.viewers || !info.src)) return <OperatorImage asset={{ id: asset.id, alt: "" }} />;
  const src = info.viewers ? videoSources(asset, article)[0]?.poster : pictureAddress(asset, article, files);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img {...pictureSizes(asset, "(min-width: 720px) 352px, 100vw")} src={src} alt="" loading="lazy" /> : null;
}

/** Phones get a lighter copy, so a tap opens the full picture for reading small print. */
function Picture({ asset, src }: { asset: PublishedMedia; src: string }) {
  // A direct request preserves the user's session and the service's private cache policy.
  const picture = (
    // eslint-disable-next-line @next/next/no-img-element
    <img loading="lazy" {...pictureSizes(asset, "(min-width: 1822px) 1312px, (min-width: 1200px) 72vw, (min-width: 641px) 100vw, 70vw")} src={src} alt={asset.alt} />
  );
  if (!asset.sizes?.length) return picture;
  return (
    <a href={src} target="_blank" rel="noopener" title="Open full size">
      {picture}
      <span className="sr-only"> (opens the full-size picture in a new tab)</span>
    </a>
  );
}

function Figure({ asset, article, preview, files }: {
  asset: PublishedMedia;
  article: PublishedArticle;
  preview: boolean;
  files?: string;
}) {
  const info = mediaInfo(asset.id);
  if (!info) return null;
  if (info.viewers) {
    const sources = preview
      ? [{ playlist: operatorVideo(asset.id, "master.m3u8"), poster: "", captions: operatorVideo(asset.id, "captions.vtt"), transcript: operatorVideo(asset.id, "transcript.txt") }]
      : videoSources(asset, article);
    return (
      <figure>
        <strong>{asset.alt}</strong>
        {sources.length ? (
          <VideoPlayer
            id={asset.id}
            title={asset.alt}
            sources={sources}
            {...(preview && { headers: operatorHeaders, picture: <OperatorImage asset={{ id: asset.id, alt: "" }} /> })}
          />
        ) : (
          <p>This video is unavailable right now.</p>
        )}
        <figcaption>{asset.credit}</figcaption>
      </figure>
    );
  }
  const copies = asset.file ? mediaAddresses.map((base) => base + "/" + asset.file) : [];
  const src = pictureAddress(asset, article, files);
  return (
    <figure>
      {info.kind === "image" ? (
        preview && !info.src && !files ? (
          <OperatorImage asset={asset} />
        ) : (
          <Picture asset={asset} src={src} />
        )
      ) : (
        <>
          <strong>{info.library ? asset.alt : info.label}</strong>
          {preview && !files ? (
            <p>{asset.alt} · Playback disabled in preview</p>
          ) : info.kind === "audio" ? (
            <audio controls preload="none" aria-label={asset.alt}>
              {(copies.length ? copies : [src]).map((address) => (
                <source key={address} src={address} />
              ))}
            </audio>
          ) : (
            <video controls playsInline muted preload="none" aria-label={asset.alt}>
              {(copies.length ? copies : [src]).map((address) => (
                <source key={address} src={address} />
              ))}
            </video>
          )}
          {asset.transcript && (
            <details open={preview}>
              <summary>Transcript</summary>
              <p>{asset.transcript}</p>
            </details>
          )}
        </>
      )}
      <figcaption>{asset.credit}</figcaption>
    </figure>
  );
}

function link(href: string, text: string, preview: boolean) {
  if (!safeLink(href)) return text;
  return preview ? (
    <span className={s.inactive}>{text}</span>
  ) : (
    <a href={href} referrerPolicy="no-referrer">
      {text}
    </a>
  );
}

function body(blocks: Block[], preview: boolean, media: (id: string) => ReactNode) {
  const rendered: ReactNode[] = [];
  const Heading = preview ? "h3" : "h2";
  for (let i = 0; i < blocks.length; i++) {
    const { kind, text, href } = blocks[i];
    if (kind === "bullet") {
      const start = i;
      while (blocks[i + 1]?.kind === "bullet") i++;
      rendered.push(
        <ul key={start}>
          {blocks.slice(start, i + 1).map((b, j) => (
            <li key={j}>{b.text}</li>
          ))}
        </ul>,
      );
    } else if (kind === "media") {
      rendered.push(media(text));
    } else if (kind === "heading") {
      rendered.push(<Heading key={i}>{text}</Heading>);
    } else if (kind === "quote") {
      rendered.push(<blockquote key={i}>{text}</blockquote>);
    } else {
      rendered.push(<p key={i}>{kind === "link" && href ? link(href, text, preview) : text}</p>);
    }
  }
  return rendered;
}

export default function EditorialArticle({
  article,
  destination,
  preview = false,
  detail = false,
  previewFiles,
}: {
  article: PublishedArticle;
  destination?: string;
  preview?: boolean;
  detail?: boolean;
  /** Address that serves a creator their own files in a preview. */
  previewFiles?: string;
}) {
  const Title = detail ? (preview ? "h2" : "h1") : "h3";
  const property = PROPERTIES[article.property];
  const context = destination && DESTINATIONS[destination];
  const heading =
    context && destination?.startsWith(article.property + ".")
      ? context
      : [property, context].filter(Boolean).join(" · ");
  const type = article.type === "In-universe transmission" ? "Fiction · " + article.type : article.type;
  const related = article.relatedContent.filter((slug) => slugPattern.test(slug) && slug !== article.slug);
  const releases = article.relatedReleases.map(getRelease).filter((r) => !!r);
  const path = articlePath(article.slug);
  const lead = detail ? undefined : (article.lead ?? leadMedia(article.sections));
  return (
    <article
      className={detail ? s.article : s.card}
      data-destination={destination}
      data-featured={article.featured}
      data-lead={Boolean(lead)}
    >
      {lead && (
        <div className={s.lead}>
          <Lead asset={lead} article={article} preview={preview} files={previewFiles} />
        </div>
      )}
      <header>
        <p className={s.context}>
          {article.featured && "Featured · "}
          {heading} · {type}
        </p>
        <Title>{detail ? article.title : link(path, article.title, preview)}</Title>
        {detail && article.subtitle && <p className={s.subtitle}>{article.subtitle}</p>}
        <p className={s.byline}>
          {article.author && <span>By {article.author}</span>}
          {article.publishedAt && (
            <time dateTime={article.publishedAt}>{publishedDay(article.publishedAt)}</time>
          )}
        </p>
        <p className={s.summary}>{article.summary}</p>
      </header>
      {detail &&
        article.sections.map((section) => (
          <div key={section.audience} className={s.section}>
            {section.audience !== "public" && <p className={s.context}>{section.audience} access</p>}
            {body(section.blocks, preview, (id) => {
              const asset = section.media.find((m) => m.id === id);
              return asset && <Figure key={id} asset={asset} article={article} preview={preview} files={previewFiles} />;
            })}
            {section.media
              .filter((asset) => !section.blocks.some((block) => block.kind === "media" && block.text === asset.id))
              .map((asset) => (
                <Figure key={asset.id} asset={asset} article={article} preview={preview} files={previewFiles} />
              ))}
          </div>
        ))}
      {article.locked && (
        <p className={s.access}>
          {article.sections.length
            ? "Additional material requires access."
            : "Public summary · Access required for the full article."}
        </p>
      )}
      {detail && (related.length > 0 || releases.length > 0) && (
        <nav className={s.related} aria-label="Related content">
          <strong>Related content</strong>
          {releases.map((r) => (
            <div key={r.slug}>{link(releaseDestination(r), r.title, preview)}</div>
          ))}
          {related.map((slug) => (
            <div key={slug}>{link(articlePath(slug), slug.replace(/-/g, " "), preview)}</div>
          ))}
        </nav>
      )}
    </article>
  );
}
