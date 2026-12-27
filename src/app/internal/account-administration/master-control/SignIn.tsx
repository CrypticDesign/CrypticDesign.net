"use client";

import { useState } from "react";
import OperatorStepUpPanel from "../OperatorStepUpPanel";
import styles from "./composer.module.css";

export default function SignIn({ csrfToken }: { csrfToken: string }) {
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  return (
    <div className={styles.login}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          e.currentTarget.reset();
          setMessage("Checking identity…");
          try {
            const { createBrowserSupabaseClient } = await import("@/lib/supabase/browser");
            const { error } = await createBrowserSupabaseClient().auth.signInWithPassword({
              email: String(fields.get("email")),
              password: String(fields.get("password")),
            });
            if (error) throw error;
            setAttempt((n) => n + 1);
            setMessage("Verify your authenticator, then open the workspace.");
          } catch {
            setMessage("Sign-in unavailable. Check your local operator account.");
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
        <button type="submit">Sign in</button>
      </form>
      <p role="status">{message}</p>
      <OperatorStepUpPanel csrfToken={csrfToken} key={attempt} />
    </div>
  );
}
