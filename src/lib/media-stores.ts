import { deleteObject, getObject, headObject, listObjects, putObject, signedLink, type ObjectStore, type Source, type StoredObject } from "./object-store.ts";

export type Side = "primary" | "backup";
export type Shelf = "public" | "private";
type Place = { side: Side; store: ObjectStore; buckets: Record<Shelf, string>; address: string };
export const SIDES: Side[] = ["primary", "backup"];
const IMMUTABLE = "public, max-age=31536000, immutable";

const loopback = (value: string) => {
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
};
function place(side: Side): Place | null {
  const read = (name: string) => process.env[`MEDIA_${side.toUpperCase()}_${name}`] ?? "";
  // Written out in full, because the site's code replaces these two names when it is built.
  const address = (side === "primary" ? process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL : process.env.NEXT_PUBLIC_MEDIA_BACKUP_URL) ?? "";
  const [endpoint, region, keyId, secret, shared, closed] = ["ENDPOINT", "REGION", "KEY_ID", "SECRET", "PUBLIC_BUCKET", "PRIVATE_BUCKET"].map(read);
  if (![endpoint, region, keyId, secret, shared, closed, address].every(Boolean) || shared === closed) return null;
  if (![endpoint, address].every((value) => value.startsWith("https://") || loopback(value))) return null;
  return { side, store: { endpoint, region, keyId, secret }, buckets: { public: shared, private: closed }, address: address.replace(/\/$/, "") };
}
/** Two independent services, or nothing. One copy alone is never treated as safe. */
export function mediaPlaces(): Place[] | null {
  const places = SIDES.map(place);
  return places.every((p) => p !== null) ? (places as Place[]) : null;
}
export const mediaStoresReady = () => mediaPlaces() !== null;
/** Test stores on this computer can't serve the live site. */
export const mediaStoresOnline = () => mediaPlaces()?.every((p) => !loopback(p.store.endpoint)) ?? false;

const health = new Map<Side, { up: boolean; until: number }>();
async function isUp(p: Place, fresh = false) {
  const known = health.get(p.side);
  if (!fresh && known && known.until > Date.now()) return known.up;
  const up = await listObjects(p.store, p.buckets.private, "health/", 1, 3000).then(() => true, () => false);
  // A store that is down is checked again soon, so it returns to use without a restart.
  health.set(p.side, { up, until: Date.now() + (up ? 30_000 : 5_000) });
  return up;
}
/** The preferred store first, then the other. A store that doesn't answer goes last. */
async function ordered() {
  const places = mediaPlaces();
  if (!places) throw Error("Media storage is unavailable");
  if (process.env.MEDIA_ACTIVE_STORE === "backup") places.reverse();
  const up = await Promise.all(places.map((p) => isUp(p)));
  return [...places.filter((_, i) => up[i]), ...places.filter((_, i) => !up[i])];
}
async function firstWith<T>(work: (p: Place) => Promise<T | null>): Promise<T | null> {
  let failed: unknown;
  let answered = false;
  for (const p of await ordered()) {
    try {
      const found = await work(p);
      if (found !== null) return found;
      answered = true;
    } catch (error) {
      failed = error;
      health.delete(p.side);
    }
  }
  if (!answered) throw failed;
  return null;
}

export const bytesSource = (bytes: Uint8Array): Source => ({ size: bytes.length, read: async (start, end) => bytes.subarray(start, end) });
/** Saves to both stores. `both` insists on two copies. Otherwise one is enough, and Check copies reports the gap. */
export async function saveMedia(
  shelf: Shelf, key: string, source: Source, type: string, { both = false, cache = IMMUTABLE, progress }: { both?: boolean; cache?: string; progress?: (bytes: number) => void } = {},
) {
  const places = await ordered();
  const saved = await Promise.allSettled(
    places.map((p) => putObject(p.store, p.buckets[shelf], key, source, { type, progress, ...(shelf === "public" && { cache }) })),
  );
  const missed = saved.filter((r) => r.status === "rejected");
  // The operator sees one plain message. The reason goes to the log, without any key or address.
  saved.forEach((r, i) => r.status === "rejected" && console.error(`Media ${places[i].side} store did not save a file:`, r.reason instanceof Error ? r.reason.message : "unknown"));
  if (missed.length > (both ? 0 : 1)) throw (missed[0] as PromiseRejectedResult).reason;
}
export const mediaSize = (shelf: Shelf, key: string) => firstWith((p) => headObject(p.store, p.buckets[shelf], key));
export const openMedia = (shelf: Shelf, key: string, range?: [number, number]) => firstWith((p) => getObject(p.store, p.buckets[shelf], key, range));
export async function readMedia(shelf: Shelf, key: string) {
  const response = await openMedia(shelf, key);
  return response && new Uint8Array(await response.arrayBuffer());
}
/** A private link that expires. It goes to a store that has the file and is answering. */
export const mediaLink = (shelf: Shelf, key: string, seconds: number, query?: Record<string, string>, only?: Side) =>
  firstWith(async (p) =>
    (only && p.side !== only) || (await headObject(p.store, p.buckets[shelf], key)) === null
      ? null
      : signedLink(p.store, "GET", p.buckets[shelf], key, { seconds, query }),
  );
export async function uploadLinks(keys: { key: string; length: number }[]) {
  const [p] = await ordered();
  return keys.map(({ key, length }) => signedLink(p.store, "PUT", p.buckets.private, key, { seconds: 3600, length }));
}
export async function listMedia(shelf: Shelf, prefix: string) {
  const all = new Map<string, StoredObject>();
  let answered = 0;
  for (const p of await ordered())
    await listObjects(p.store, p.buckets[shelf], prefix).then(
      (found) => { answered++; found.forEach((o) => all.has(o.key) || all.set(o.key, o)); },
      () => health.delete(p.side),
    );
  if (!answered) throw Error("Media storage is unavailable");
  return [...all.values()];
}
/** Deleting needs both stores, or a removed file could come back from the other one. */
export async function removeMedia(shelf: Shelf, keys: string[]) {
  for (const p of mediaPlaces() ?? []) for (const key of keys) await deleteObject(p.store, p.buckets[shelf], key);
}

export type StoreReport = {
  online: boolean;
  preferred: Side;
  stores: { side: Side; host: string; up: boolean; files: number; bytes: number }[];
  missing: { shelf: Shelf; key: string; size: number; on: Side }[];
};
async function survey() {
  const places = mediaPlaces();
  if (!places) return null;
  const shelves: Shelf[] = ["public", "private"];
  const found = await Promise.all(
    places.map(async (p) => {
      if (!(await isUp(p, true))) return null;
      return Promise.all(shelves.map((shelf) => listObjects(p.store, p.buckets[shelf]))).catch(() => null);
    }),
  );
  const missing: StoreReport["missing"] = [];
  if (found[0] && found[1])
    for (const [i, on] of SIDES.entries())
      for (const [s, shelf] of shelves.entries()) {
        const here = new Map(found[i]![s].map((o) => [o.key, o.size]));
        for (const { key, size } of found[1 - i]![s])
          // Unfinished uploads are temporary and have one copy on purpose. Story files change, so Releases looks after them.
          if (!/^(uploads|stories)\//.test(key) && here.get(key) !== size) missing.push({ shelf, key, size, on });
      }
  return { places, found, missing };
}
export async function compareStores(): Promise<StoreReport | null> {
  const result = await survey();
  if (!result) return null;
  return {
    online: mediaStoresOnline(),
    preferred: process.env.MEDIA_ACTIVE_STORE === "backup" ? "backup" : "primary",
    stores: result.places.map((p, i) => {
      const files = result.found[i]?.flat() ?? [];
      return { side: p.side, host: new URL(p.store.endpoint).host, up: result.found[i] !== null, files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) };
    }),
    missing: result.missing,
  };
}
/** Copies each file that one store lacks from the store that has it. Nothing is replaced or deleted. */
export async function copyMissing() {
  const result = await survey();
  if (!result) throw Error("Media storage is unavailable");
  let copied = 0;
  for (const { shelf, key, size, on } of result.missing) {
    const to = result.places.find((p) => p.side === on)!;
    const from = result.places.find((p) => p.side !== on)!;
    if ((await headObject(to.store, to.buckets[shelf], key)) !== null) continue;
    const first = await getObject(from.store, from.buckets[shelf], key, size ? [0, 0] : undefined);
    if (!first) continue;
    await first.arrayBuffer();
    const read = async (start: number, end: number) => {
      if (end <= start) return new Uint8Array();
      const response = await getObject(from.store, from.buckets[shelf], key, [start, end - 1]);
      const bytes = response && new Uint8Array(await response.arrayBuffer());
      if (bytes?.length !== end - start) throw Error("The copy was interrupted");
      return bytes;
    };
    await putObject(to.store, to.buckets[shelf], key, { size, read }, {
      type: first.headers.get("content-type") ?? "application/octet-stream",
      ...(shelf === "public" && { cache: IMMUTABLE }),
    });
    copied++;
  }
  return copied;
}
