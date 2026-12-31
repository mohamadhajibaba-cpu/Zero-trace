"use client";

import { useState } from "react";
import { api, formatNumber, formatTime, timeAgo, useData, windowLabel, PROVIDER_TONE, type ProviderStatus } from "@/lib/client";
import { Badge, Button, Icon, Panel, ProgressBar, Spinner } from "./terminal";

export default function ProvidersPage() {
  const { data, error, loading, reload } = useData<{ providers: ProviderStatus[] }>("/api/providers", 10_000);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-6">
      <header>
        <div className="label">Administration · signed in</div>
        <h1 className="text-[26px] font-semibold tracking-tight">Providers</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-[var(--text-muted)]">
          Status comes from stored credentials, logged requests and active cooldowns. A capability shows “verified” only after its own
          endpoint succeeded in the last 24 hours. Saving a new key does not lift a rate-limit cooldown.
        </p>
      </header>
      {(message || error) && <div role="status" className="panel px-4 py-3 text-[13px]">{message ?? error}</div>}
      {loading && <div className="skeleton h-96 w-full" />}
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {data?.providers.map((p) => <Card key={p.id} provider={p} done={(text) => { setMessage(text); reload(); }} />)}
      </div>
    </div>
  );
}

function Card({ provider: p, done }: { provider: ProviderStatus; done: (message: string) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    try {
      done(await task());
    } catch (e) {
      done(`${p.name}: ${e instanceof Error ? e.message : "failed"}`);
    } finally {
      setBusy(false);
    }
  };
  const save = (value: string) => run(async () => {
    await api("/api/providers", { method: "POST", body: JSON.stringify({ provider: p.id, apiKey: value }) });
    setKey("");
    return `${p.name}: key stored encrypted on the server.`;
  });
  return (
    <Panel title={p.name} subtitle={p.tagline} action={<Badge tone={PROVIDER_TONE[p.state]}>{p.state.toUpperCase()}</Badge>} bodyClassName="p-4 space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {([["Discovery", p.discovery, p.verified.discovery], ["Balance", p.balance, p.verified.balance], ["Pricing", p.pricing, p.verified.pricing]] as const).map(([label, on, networks]) => (
          <Badge key={label} tone={networks.length ? "emerald" : on ? "amber" : "muted"}>
            {label}: {networks.length ? `verified (${networks.join(", ")})` : on ? "not verified" : "no"}
          </Badge>
        ))}
        {p.requiresPayment && <Badge tone="red">Payment method required</Badge>}
      </div>
      <p className="text-[12px] text-[var(--text-muted)]">{p.note}</p>
      {p.pause && <p className="text-[12px] text-amber-300">Cooling down until {formatTime(p.pause.until)}: {p.pause.reason}</p>}
      {p.id !== "goldrush" && p.quota.filter((q) => q.seconds >= 60).map((q) => (
        <div key={q.seconds}>
          <div className="mb-1 flex justify-between text-[11px] text-[var(--text-muted)]">
            <span>Requests per {windowLabel(q.seconds)}</span><span className="mono">{formatNumber(q.used)} / {formatNumber(q.limit)}</span>
          </div>
          <ProgressBar value={q.used} max={q.limit} tone={q.used >= q.limit * 0.8 ? "amber" : undefined} />
        </div>
      ))}
      <div className="text-[11.5px] text-[var(--text-dim)]">
        24h: {p.counts.day} requests · {p.counts.errors} errors · {p.counts.rateLimited} rate-limited · last success {p.lastSuccessAt ? timeAgo(p.lastSuccessAt) : "never"}
      </div>
      {p.lastError && <p className="line-clamp-2 break-all text-[11px] text-red-300">Last error: {p.lastError}</p>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (key.trim()) void save(key); }}>
        <input aria-label={`${p.name} API key`} type="password" autoComplete="off" className="input input-mono" placeholder={p.keyMasked ?? (p.requiresKey ? "API key" : "Optional key")} value={key} onChange={(e) => setKey(e.target.value)} />
        <Button size="sm" type="submit" disabled={busy || !key.trim()}>Save</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || p.id === "goldrush"} onClick={() => run(async () => {
          const r = await api<{ health: { message: string } }>(`/api/providers/${p.id}`, { method: "POST" });
          return `${p.name}: ${r.health.message}`;
        })}>{busy ? <Spinner size={12} /> : <Icon name="activity" size={12} />} Test</Button>
        {p.keySource === "stored" && <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (window.confirm(`Remove the ${p.name} key?`)) void run(async () => { await api(`/api/providers/${p.id}`, { method: "DELETE" }); return `${p.name}: key removed.`; }); }}>Remove key</Button>}
        {p.id === "ethplorer" && !p.hasKey && <Button size="sm" onClick={() => save("freekey")}>Use shared freekey</Button>}
        <a className="ml-auto text-[12px] text-[var(--text-muted)] underline" href={p.docsUrl} target="_blank" rel="noopener noreferrer">Docs</a>
      </div>
      <details className="text-[12px] text-[var(--text-muted)]">
        <summary className="cursor-pointer">Free tier and setup ({p.keyEnv})</summary>
        <p className="mt-2">{p.freeTier}</p>
        <ul className="mt-1 list-disc pl-4">{p.instructions.map((i) => <li key={i}>{i}</li>)}</ul>
      </details>
    </Panel>
  );
}
