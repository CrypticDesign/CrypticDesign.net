import { getRelease } from "./releases.ts";

export type EntertainmentNavIcon = "all" | "arcade" | "music" | "video" | "stories";
export type EntertainmentDestination = "overview" | "arcade" | "music" | "video" | "stories";

export type EntertainmentNavItem = {
  href: string;
  label: string;
  description: string;
  icon: EntertainmentNavIcon;
  theme: "blue" | "cyan" | "indigo" | "violet" | "magenta" | "blue";
};

export const ENTERTAINMENT_NAV_ITEMS: readonly EntertainmentNavItem[] = [
  { href: "/entertainment", label: "Overview", description: "Entertainment", icon: "all", theme: "cyan" },
  { href: "/entertainment/arcade", label: "Arcade", description: "Games & interactive worlds", icon: "arcade", theme: "cyan" },
  { href: "/audio", label: "Music", description: "Sound & signal", icon: "music", theme: "cyan" },
  { href: "/entertainment/video", label: "Video", description: "Watch & listen", icon: "video", theme: "cyan" },
  { href: "/entertainment/stories", label: "Stories", description: "Dev logs & diaries", icon: "stories", theme: "cyan" },
] as const;

export const ARCADE_CATEGORIES = [
  { slug: "all", label: "Lobby" },
  { slug: "singularis", label: "Singularis" },
  { slug: "lifa", label: "Lifa" },
] as const;

export const MUSIC_CATEGORIES = [
  { slug: "all", label: "All Music" },
  { slug: "singularis", label: "Singularis" },
  { slug: "cryptic-signal", label: "Cryptic Signal" },
  { slug: "songs", label: "Songs" },
  { slug: "scores", label: "Scores" },
  { slug: "soundscapes", label: "Soundscapes" },
  { slug: "collections", label: "Collections" },
] as const;

export const VIDEO_CATEGORIES = [
  { slug: "all", label: "All Video" },
  { slug: "singularis", label: "Singularis" },
  { slug: "episodes", label: "Episodes" },
  { slug: "shorts", label: "Shorts" },
  { slug: "transmissions", label: "Transmissions" },
  { slug: "trailers", label: "Trailers" },
  { slug: "behind-the-work", label: "Behind the Work" },
  { slug: "visualizers", label: "Visualizers" },
] as const;

export const ARCADE_GENRES = ["Action", "Adventure", "Strategy", "RPG", "Puzzle", "Simulation", "Rhythm", "Shooter"] as const;

export type ArcadeCategorySlug = (typeof ARCADE_CATEGORIES)[number]["slug"];
export type MusicCategorySlug = (typeof MUSIC_CATEGORIES)[number]["slug"];
export type VideoCategorySlug = (typeof VIDEO_CATEGORIES)[number]["slug"];

export function arcadeCategory(slug: string | undefined) {
  return ARCADE_CATEGORIES.find((category) => category.slug === slug);
}

export function musicCategory(slug: string | undefined) {
  return MUSIC_CATEGORIES.find((category) => category.slug === slug);
}

export function videoCategory(slug: string | undefined) {
  return VIDEO_CATEGORIES.find((category) => category.slug === slug);
}

export function entertainmentCategoryHref(destination: "arcade" | "music" | "video", slug: string) {
  if (destination === "arcade" && slug === "singularis") return "/products/singularis";
  if (destination === "arcade" && slug === "lifa") return "/products/lifa";
  const roots = { arcade: "/entertainment/arcade", music: "/audio", video: "/entertainment/video" } as const;
  const queries = { arcade: "genre", music: "filter", video: "filter" } as const;
  return slug === "all" ? roots[destination] : `${roots[destination]}?${queries[destination]}=${slug}`;
}

const ENTERTAINMENT_NAV_ROOTS = ["/entertainment", "/audio", "/products", "/releases"] as const;

export function isEntertainmentNavigationRelevant(pathname: string) {
  return ENTERTAINMENT_NAV_ROOTS.some(
    (root) => pathname === root || pathname.startsWith(`${root}/`),
  );
}

function releaseFromPath(pathname: string) {
  const slug = pathname.match(/^\/releases\/([^/]+)\/?$/)?.[1];
  return slug ? getRelease(slug) : undefined;
}

export function entertainmentDestinationForPath(pathname: string): EntertainmentDestination {
  if (
    pathname === "/entertainment/arcade"
    || pathname.startsWith("/entertainment/arcade/")
    || pathname === "/products/singularis"
    || pathname.startsWith("/products/singularis/")
    || pathname === "/products/lifa"
    || pathname.startsWith("/products/lifa/")
  ) return "arcade";

  if (
    pathname === "/audio"
    || pathname.startsWith("/audio/")
    || pathname === "/entertainment/listening-rooms"
    || pathname.startsWith("/entertainment/listening-rooms/")
  ) return "music";

  if (
    pathname === "/entertainment/video"
    || pathname.startsWith("/entertainment/video/")
  ) return "video";

  if (pathname === "/entertainment/stories") return "stories";

  const release = releaseFromPath(pathname);
  // Studio stories share the /releases/ address. Any name that is not a catalog release is a story.
  if (!release && /^\/releases\/[^/]+\/?$/.test(pathname)) return "stories";
  if (release?.kind === "game") return "arcade";
  if (release?.kind === "audio") return "music";
  if (release?.kind === "video") return "video";
  return "overview";
}

export function entertainmentCategoryForPath(pathname: string) {
  if (pathname === "/products/singularis" || pathname.startsWith("/products/singularis/")) return "singularis";
  if (pathname === "/products/lifa" || pathname.startsWith("/products/lifa/")) return "lifa";
  if (pathname === "/entertainment/listening-rooms" || pathname.startsWith("/entertainment/listening-rooms/")) return "collections";

  const release = releaseFromPath(pathname);
  if (release?.productSlug === "singularis" && ["game", "audio", "video"].includes(release.kind)) return "singularis";
  return undefined;
}

export function isEntertainmentDestinationActive(pathname: string, href: string) {
  const destination = entertainmentDestinationForPath(pathname);
  if (href === "/entertainment") return isEntertainmentNavigationRelevant(pathname) && destination === "overview";
  if (href === "/entertainment/arcade") return destination === "arcade";
  if (href === "/audio") return destination === "music";
  if (href === "/entertainment/video") return destination === "video";
  if (href === "/entertainment/stories") return destination === "stories";
  return pathname === href || pathname.startsWith(`${href}/`);
}
