"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/client";
import { Button, Field, Icon, Panel, Spinner } from "./terminal";

export default function LoginForm({ next, configured }: { next: string; configured: boolean }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/session", { method: "POST", body: JSON.stringify({ password }) });
      window.location.assign(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <Panel title="Administrator sign in" subtitle="The scanner itself is public and needs no account." bodyClassName="p-5">
        {!configured ? (
          <p role="alert" className="text-[13px] text-amber-300">
            Admin access is closed because no password is set. Add <span className="mono">ADMIN_PASSWORD</span> (at least 12
            characters) to the server environment and restart.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Password">
              <input aria-label="Password" type="password" autoComplete="current-password" autoFocus required className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error && <div role="alert" className="text-[13px] text-red-300">{error}</div>}
            <Button type="submit" variant="primary" block disabled={busy || !password}>
              {busy ? <Spinner /> : <Icon name="shield" size={14} />} Sign in
            </Button>
          </form>
        )}
      </Panel>
    </div>
  );
}
