import Link from "next/link";
import { articlePath, leadMedia, mediaInfo, PROPERTIES, publishedDay } from "@/lib/editorial";
import { siteStories, type SiteStory } from "@/lib/site-stories";
import { publicFile, publicPoster } from "@/lib/video";
import s from "./studio-stories.module.css";

export const STORIES_PATH = "/entertainment/stories";

function picture(story: SiteStory) {
  const lead = leadMedia(story.sections);
  if (!lead) return null;
  const src = lead.src ?? (lead.file && publicFile(lead.file)) ?? publicPoster(lead.id) ?? mediaInfo(lead.id)?.src;
  return src ? { src, srcSet: lead.sizes?.map(({ file, width }) => `${publicFile(file)} ${width}w`).join(", ") || undefined } : null;
}

function StoryCard({ story, large }: { story: SiteStory; large: boolean }) {
  const image = picture(story);
  return (
    <Link href={articlePath(story.slug)} className={s.card} data-large={large} data-story={story.slug}>
      <div className={s.picture}>
        {/* Stories keep their own copies for each screen size, so the site's image service is not used. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image && <img src={image.src} srcSet={image.srcSet} sizes={large ? "(min-width: 1000px) 860px, 100vw" : "(min-width: 1000px) 420px, 100vw"} alt="" loading="lazy" />}
      </div>
      <div className={s.words}>
        <span className="kicker">{[PROPERTIES[story.property], story.type].filter(Boolean).join(" · ")}</span>
        <h3>{story.title}</h3>
        <p>{story.summary}</p>
        <small>
          <time dateTime={story.publishedAt}>{publishedDay(story.publishedAt)}</time>
          <b>Read Story <span aria-hidden="true">→</span></b>
        </small>
      </div>
    </Link>
  );
}

/** The newest story is large. The rest sit beside and below it. */
export function StoryGrid({ stories }: { stories: SiteStory[] }) {
  return (
    <div className={s.grid} data-count={Math.min(stories.length, 3)}>
      {stories.map((story, index) => <StoryCard key={story.slug} story={story} large={index === 0} />)}
    </div>
  );
}

/** One line that names the newest story, for the top of a page. */
export async function NewestStory({ className }: { className?: string }) {
  const [story] = await siteStories();
  if (!story) return null;
  return (
    <div className={className} data-newest-story>
      <span>New story</span>
      <Link href={articlePath(story.slug)}>{story.title} <span aria-hidden="true">→</span></Link>
    </div>
  );
}

/** Newest public stories, for any page. Shows nothing when there are none. */
export default async function StudioStories({ title = "Latest stories", except, accent = "blue" }: { title?: string; except?: string; accent?: string }) {
  const stories = (await siteStories()).filter((story) => story.slug !== except).slice(0, 3);
  if (!stories.length) return null;
  return (
    <section data-section-accent={accent} data-studio-stories aria-labelledby="studio-stories-title">
      <div className="public-home-v2__heading">
        <div><span className="kicker">From the studio</span><h2 id="studio-stories-title">{title}</h2></div>
        <Link href={STORIES_PATH} className="text-link">See All Stories <span aria-hidden="true">→</span></Link>
      </div>
      <StoryGrid stories={stories} />
    </section>
  );
}
