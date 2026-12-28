/**
 * Which database the studio tools may use. A database on this computer is always allowed.
 * One online project can be named in EDITORIAL_HOSTED_PROJECT, for example "abcdefghijklmnopqrst".
 * The name must match exactly, so a copied setting can't point the tools at another project.
 */
export function editorialProjectAllowed(address: string | undefined, named: string | undefined) {
  try {
    const url = new URL(address!);
    if (url.protocol === "http:") return ["localhost", "127.0.0.1"].includes(url.hostname);
    return url.protocol === "https:" && /^[a-z]{20}$/.test(named ?? "") && url.host === named + ".supabase.co";
  } catch {
    return false;
  }
}
