"use client";

import { useEffect, useState } from "react";
import OperatorStepUpPanel from "../OperatorStepUpPanel";
import styles from "./composer.module.css";

/** Two steps, one on screen at a time: the password, then the authenticator. */
export default function SignIn({ csrfToken }: { csrfToken: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // undefined: still checking. null: nobody is signed in.
  const [email, setEmail] = useState<string | null>();

  useEffect(() => {
    let active = true;
    void import("@/lib/supabase/browser")
      .then(({ createBrowserSupabaseClient }) => createBrowserSupabaseClient().auth.getUser())
      .then(({ data }) => active && setEmail(data.user?.email ?? null))
      .catch(() => active && setEmail(null));
    return () => {
      active = false;
    };
  }, []);

  if (email === undefined) return <p role="status">Checking your sign-in…</p>;
  if (email)
    return (
      <div className={styles.login}>
        <h2>Step 2 of 2: your authenticator</h2>
        <p>
          Signed in as <strong>{email}</strong>. Your password was accepted.
        </p>
        <OperatorStepUpPanel csrfToken={csrfToken} onVerified={() => window.setTimeout(() => window.location.reload(), 600)} />
        <button
          type="button"
          className="button secondary"
          onClick={async () => {
            const { createBrowserSupabaseClient } = await import("@/lib/supabase/browser");
            await createBrowserSupabaseClient().auth.signOut({ scope: "local" });
            setMessage("");
            setEmail(null);
          }}
        >
          Use another account
        </button>
      </div>
    );
  return (
    <div className={styles.login}>
      <h2>Step 1 of 2: your password</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fields = new FormData(form);
          setBusy(true);
          setMessage("Checking identity…");
          try {
            const response = await fetch("/api/operator/sign-in", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-cry-operator-request": "1", "x-cry-operator-csrf": csrfToken },
              body: JSON.stringify({ email: fields.get("email"), password: fields.get("password") }),
            });
            if (!response.ok) throw Error();
            setEmail(String(fields.get("email")));
          } catch {
            (form.elements.namedItem("password") as HTMLInputElement).value = "";
            setMessage("Sign-in failed. Check your email and password, and that this account can use Master Control.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Operator email
          <input required name="email" type="email" autoComplete="username" />
        </label>
        <label>
          Password
          <input required name="password" type="password" autoComplete="current-password" />
        </label>
        <button type="submit" disabled={busy}>Sign in</button>
      </form>
      <p role="status">{message}</p>
    </div>
  );
}
