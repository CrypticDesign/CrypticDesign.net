"use client";

import { useCallback, useEffect, useState } from "react";
import { fileSize } from "@/lib/creator-library";
import type { StoreReport } from "@/lib/media-stores";
import s from "./workspace.module.css";

type Request = <T>(params: Record<string, string>, body?: object) => Promise<T>;
const names = { primary: "Main store", backup: "Second store" };

/** A live check of both copies, unlike the written list below it. */
export default function MediaStorage({ request }: { request: Request }) {
  const [report, setReport] = useState<StoreReport | null>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const act = useCallback(
    async (copy: boolean) => {
      setBusy(true);
      setError("");
      setNote("");
      try {
        const result = copy
          ? await request<{ report: StoreReport | null; copied: number }>({}, { action: "stores_copy", requestId: crypto.randomUUID() })
          : await request<{ report: StoreReport | null; copied?: number }>({ action: "stores" });
        setReport(result.report);
        if (copy) setNote(`Files copied: ${result.copied}.`);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [request],
  );
  useEffect(() => {
    void act(false);
  }, [act]);
  const allUp = report?.stores.every((store) => store.up);
  return (
    <section className={s.panel} aria-label="Media storage">
      <h2>Media storage</h2>
      <p className={s.empty}>
        Every file is kept in two separate stores. If one stops answering, the site and the video player use the other.
      </p>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div role="status" className={s.message}>
        {note}
      </div>
      {report === undefined ? (
        <p className={s.empty}>{busy ? "Checking both stores…" : "The check didn’t finish."}</p>
      ) : report === null ? (
        <p className={s.empty}>Media stores aren’t set up here. Creator files stay in a private folder on this computer.</p>
      ) : (
        <>
          {!report.online && <p className={s.empty}>These are test stores on this computer. The live site can’t use them.</p>}
          <ul className={s.records}>
            {report.stores.map((store) => (
              <li key={store.side}>
                <div className={s.recordTitle}>
                  <div>
                    <h3>{names[store.side]}</h3>
                    <p>
                      {store.host}
                      {store.up && ` · ${store.files.toLocaleString()} files · ${fileSize(store.bytes)}`}
                      {store.side === report.preferred && " · Used first"}
                    </p>
                  </div>
                  <span className="account-status-label" data-state={store.up ? "open" : "closed"}>
                    {store.up ? "Answering" : "Not answering"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <p>
            {!allUp
              ? "The copies can’t be compared until both stores answer."
              : report.missing.length
                ? `Files with only one good copy: ${report.missing.length} (${fileSize(report.missing.reduce((sum, f) => sum + f.size, 0))}).`
                : "Every file has two copies."}
          </p>
        </>
      )}
      <div className={s.wrap}>
        <button className="button secondary" disabled={busy} onClick={() => void act(false)}>
          Check both stores
        </button>
        {allUp && Boolean(report?.missing.length) && (
          <button className="button home-primary-cta" disabled={busy} onClick={() => void act(true)}>
            Copy missing files
          </button>
        )}
      </div>
    </section>
  );
}
