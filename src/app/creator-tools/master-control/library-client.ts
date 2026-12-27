import { FILE_LIMIT, PART_SIZE } from "@/lib/creator-library";

export class LibraryError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const endpoint = "/api/creator/library";

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint + path, { credentials: "same-origin", cache: "no-store", ...init });
  } catch {
    throw new LibraryError("Connection lost. Check your connection and try again.", 0);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new LibraryError(result?.error ?? "Your library is unavailable. Please try again.", response.status);
  return result;
}

export const readLibrary = <T>(path = "") => send<T>(path, {});
export const changeLibrary = <T>(binding: string, body: object) =>
  send<T>("", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Creator-Workspace": binding },
    body: JSON.stringify(body),
  });

/** Sends a file in small parts, straight to storage when it is set up. The server checks it before saving anything to the library. */
export async function uploadFile(binding: string, file: File, progress: (percent: number) => void) {
  if (!file.size) throw new LibraryError("This file is empty.", 422);
  if (file.size > FILE_LIMIT) throw new LibraryError("Files can be up to 50 MB.", 422);
  const upload = crypto.randomUUID();
  const parts = Math.ceil(file.size / PART_SIZE);
  const { links } = await send<{ links: string[] | null }>(`/upload?upload=${upload}&size=${file.size}`, {
    method: "POST",
    headers: { "X-Creator-Workspace": binding },
  });
  for (let part = 0; part < parts; part++) {
    progress(Math.round((part / parts) * 100));
    const body = file.slice(part * PART_SIZE, (part + 1) * PART_SIZE, "application/octet-stream");
    if (links) {
      let sent = false;
      for (let attempt = 0; attempt < 3 && !sent; attempt++)
        sent = await fetch(links[part], { method: "PUT", body, credentials: "omit" }).then((r) => r.ok, () => false);
      if (!sent) throw new LibraryError("Connection lost. Check your connection and try again.", 0);
      continue;
    }
    await send(`/upload?upload=${upload}&part=${part}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Creator-Workspace": binding },
      body,
    });
  }
  progress(100);
  return { upload, parts, fileName: file.name };
}

export const fileAddress = (id: string, number: number, download = false) =>
  `${endpoint}?id=${id}&number=${number}${download ? "&download" : ""}`;
