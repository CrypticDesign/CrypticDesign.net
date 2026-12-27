import { delivery } from "@/lib/editorial-server";
import { DESTINATIONS, leadMedia } from "@/lib/editorial";
import { siteStories } from "@/lib/site-stories";
import EditorialArticle from "./EditorialArticle";

export default async function EditorialPlacement({ destination }: { destination: string }) {
  const local = await delivery(destination, null);
  // Stories on the live site. A local copy of the same story takes its place.
  const articles = [
    ...local,
    ...(await siteStories(destination)).filter((story) => !local.some((article) => article.slug === story.slug)),
  ];
  if (!articles.length) return null;
  return (
    <section
      id={
        destination === "singularis.communications"
          ? "communications"
          : destination === "singularis.arcade"
            ? "development"
            : undefined
      }
      data-editorial={destination}
      className="shell grid gap-5 py-8"
      aria-label={DESTINATIONS[destination]}
    >
      <h2 className="section-title">
        {destination === "singularis.communications" ? "Singularis Communications" : "From the studio"}
      </h2>
      {articles
        .sort((a, b) => Number(b.featured) - Number(a.featured))
        .map((article) => (
          <EditorialArticle
            key={article.slug}
            destination={destination}
            article={{
              ...article,
              lead: leadMedia(article.sections),
              sections: article.sections.map(({ audience }) => ({ audience, blocks: [], media: [] })),
              relatedReleases: [],
              relatedContent: [],
            }}
          />
        ))}
    </section>
  );
}
