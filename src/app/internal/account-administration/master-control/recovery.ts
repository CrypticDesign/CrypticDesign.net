import type { Document as Draft } from "@/lib/editorial";

// Only ciphertext is persisted, in this tab. A fresh, authorized library read
// supplies the key for this operator session. Separate records bind to their version.
async function key(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(name: string, secret: string, draft: Draft) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(name);
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    await key(secret),
    new TextEncoder().encode(JSON.stringify(draft)),
  );
  return JSON.stringify({ iv: Array.from(iv), data: Array.from(new Uint8Array(bytes)) });
}
export async function recover(name: string, secret: string, raw: string): Promise<Draft> {
  const saved = JSON.parse(raw);
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(saved.iv), additionalData: new TextEncoder().encode(name) },
    await key(secret),
    new Uint8Array(saved.data),
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}
