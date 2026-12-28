"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import styles from "./operator-console.module.css";

type TotpFactor = { id: string; friendlyName: string };

export default function OperatorStepUpPanel({ csrfToken, onVerified }: { csrfToken: string; onVerified?: () => void }) {
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("Loading verified TOTP factors…");
  const [canSetUp, setCanSetUp] = useState(false);
  const [setup, setSetup] = useState<{ id: string; picture: string; secret: string } | null>(null);

  useEffect(() => {
    let active = true;
    void import("@/lib/supabase/browser")
      .then(({ createBrowserSupabaseClient }) => {
        if (active) setSupabase(createBrowserSupabaseClient());
      })
      .catch(() => {
        if (active) setStatus("Supabase authentication is not configured.");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadFactors() {
      if (!supabase) return;
      const result = await supabase.auth.mfa.listFactors();
      if (!active) return;
      if (result.error) {
        setStatus("Verified TOTP factors are unavailable.");
        return;
      }
      const verified = result.data.totp.map((factor, index) => ({
        id: factor.id,
        friendlyName: factor.friendly_name?.trim() || `Authenticator ${index + 1}`,
      }));
      setFactors(verified);
      setFactorId(verified[0]?.id ?? "");
      setCanSetUp(!verified.length);
      setStatus(verified.length ? "Enter a current six-digit authenticator code." : "No authenticator app is set up yet. Set one up to continue.");
    }
    void loadFactors();
    return () => { active = false; };
  }, [supabase]);

  // Someone who has no authenticator yet adds their first one here. It grants nothing: only an approved operator gets a session.
  async function startSetup() {
    if (!supabase || pending) return;
    setPending(true);
    setStatus("Preparing your authenticator…");
    try {
      const listed = await supabase.auth.mfa.listFactors();
      if (listed.error || listed.data.totp.length) throw Error();
      // A setup that was started and never finished would block a new one.
      for (const factor of listed.data.all)
        if (factor.factor_type === "totp" && factor.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: factor.id });
      const added = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator 1", issuer: "Cryptic Design Studio" });
      if (added.error) throw Error();
      setSetup({ id: added.data.id, picture: added.data.totp.qr_code, secret: added.data.totp.secret });
      setFactorId(added.data.id);
      setCanSetUp(false);
      setStatus("Scan the code with your authenticator app, then enter the six digits it shows.");
    } catch {
      setStatus("The authenticator couldn’t be set up. Sign in again and try once more.");
    } finally {
      setPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !factorId || !/^\d{6}$/.test(code) || pending) return;
    setPending(true);
    setStatus("Verifying fresh TOTP step-up…");
    try {
      const verification = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
      if (verification.error) {
        setStatus("TOTP verification failed.");
        return;
      }
      if (setup) {
        setFactors([{ id: setup.id, friendlyName: "Authenticator 1" }]);
        setSetup(null);
      }
      const issuance = await fetch("/api/operator/session", {
        method: "POST",
        headers: {
          "x-cry-operator-request": "1",
          "x-cry-operator-csrf": csrfToken,
        },
        credentials: "same-origin",
        cache: "no-store",
      });
      setStatus(issuance.ok
        ? "Fresh step-up verified. The local operator session is active for up to 15 minutes; lookup and mutation authority still depend on their separate gates and live capabilities."
        : "Operator session issuance was denied.");
      if (issuance.ok) onVerified?.();
    } catch {
      setStatus("Operator session issuance is unavailable.");
    } finally {
      setCode("");
      setPending(false);
    }
  }

  return (
    <form className={styles.stepUpForm} onSubmit={submit}>
      {canSetUp ? <button className="button secondary" type="button" onClick={() => void startSetup()} disabled={pending}>Set up an authenticator app</button> : null}
      {setup ? (
        <div className={styles.stepUpSetup}>
          {/* The picture is made for this page only and stays in memory. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.picture} alt="Code to scan with your authenticator app" width={180} height={180} />
          <details>
            <summary>Can’t scan it?</summary>
            <p>Type this setup key into the app. Keep it private.</p>
            <code>{setup.secret}</code>
          </details>
        </div>
      ) : null}
      {factors.length > 1 ? (
        <label>
          Authenticator
          <select value={factorId} onChange={(event) => setFactorId(event.target.value)} disabled={pending}>
            {factors.map((factor) => <option key={factor.id} value={factor.id}>{factor.friendlyName}</option>)}
          </select>
        </label>
      ) : null}
      <label>
        Authenticator code
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          disabled={pending || !factorId}
          aria-describedby="operator-step-up-status"
        />
      </label>
      <button className="button secondary" type="submit" disabled={pending || !factorId || !/^\d{6}$/.test(code)}>
        {pending ? "Verifying…" : "Verify and start session"}
      </button>
      <p id="operator-step-up-status" role="status" aria-live="polite">{status}</p>
    </form>
  );
}
