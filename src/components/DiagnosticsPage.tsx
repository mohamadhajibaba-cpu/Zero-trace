"use client";

import { useState } from "react";
import { api, formatNumber, timeAgo, useData, PROVIDER_TONE, type ProviderStatus } from "@/lib/client";
import { Badge, Button, CHART_COLORS, Field, Icon, Panel, ProgressBar, Toggle } from "./terminal";

interface Settings { dailyBudget: number; tokensPerNetwork: number; holdersPerToken: number; publicScans: boolean }
interface Data {
  providers: ProviderStatus[];
  events: Array<{ id: number; level: string; stage: string; message: string; sessionId: number | null; createdAt: string }>;
  settings: Settings;
  tokens: Array<{ id: number; networkId: string; symbol: string; tokenAddress: string; verified: boolean }>;
  hourly: Array<{ hour: number; provider: string; n: number }>;
  prices: Array<{ networkId: string; token: string; provider: string; price: number | null; priceAt: string; stale: boolean }>;
  budget: { daily: number; usedToday: number };
  serverTime: number;
}

export default function DiagnosticsPage() {
  const { data, error, loading, reload } = useData<Data>("/api/diagnostics", 10_000);
  const [message, setMessage] = useState<string | null>(null);
  const run = async (task: () => Promise<unknown>, ok: string) => {
    try {
      await task();
      setMessage(ok);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Failed");
    }
  };
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-6">
      <header>
        <div className="label">Administration</div>
        <h1 className="text-[26px] font-semibold tracking-tight">Diagnostics</h1>
      </header>
      {(message || error) && <div role="status" className="panel px-4 py-3 text-[13px]">{message ?? error}</div>}
      {loading && <div className="skeleton h-96 w-full" />}
      {data && (
        <>
          <Panel title="Requests in the last 24 hours" subtitle="All scans and manual checks. A scan's own count is shown on the scanner." bodyClassName="p-4 space-y-3">
            <div className="flex justify-between text-[13px]"><span>Global daily budget</span><span className="mono">{formatNumber(data.budget.usedToday)} / {formatNumber(data.budget.daily)}</span></div>
            <ProgressBar value={data.budget.usedToday} max={data.budget.daily} />
            <Chart hourly={data.hourly} now={data.serverTime} />
          </Panel>
          <Panel title="Provider health">
            <div className="grid gap-px bg-[var(--border)] sm:grid-cols-3 lg:grid-cols-5">
              {data.providers.map((p) => (
                <div key={p.id} className="bg-[var(--panel)] p-3">
                  <div className="mb-1 text-[13px] font-medium">{p.name}</div>
                  <Badge tone={PROVIDER_TONE[p.state]}>{p.state}</Badge>
                  <div className="mt-1 text-[11px] text-[var(--text-dim)]">
                    {[p.discovery && "discovery", p.balance && "balance", p.pricing && "pricing"].filter(Boolean).join(" · ") || "inactive"}
                  </div>
                  <div className="text-[11px] text-[var(--text-dim)]">{p.counts.day} req / 24h</div>
                </div>
              ))}
            </div>
          </Panel>
          <div className="grid gap-5 lg:grid-cols-2">
            <SettingsPanel initial={data.settings} run={run} />
            <Panel title="Scan event log">
              <div className="max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
                {!data.events.length && <p className="p-4 text-[13px] text-[var(--text-muted)]">No events yet.</p>}
                {data.events.map((e) => (
                  <div key={e.id} className="px-4 py-2 text-[12px]">
                    <div className={e.level === "error" ? "text-red-300" : e.level === "warn" ? "text-amber-300" : ""}>{e.message}</div>
                    <div className="text-[10.5px] text-[var(--text-dim)]">{e.level} · {e.stage} · scan {e.sessionId ?? "—"} · {timeAgo(e.createdAt)}</div>
                  </div>
                ))}
              </div>
            </Panel>
            <Tokens tokens={data.tokens} run={run} />
            <Panel title="Price cache">
              <div className="max-h-80 overflow-y-auto">
                <table className="table cards">
                  <thead><tr><th>Asset</th><th>Source</th><th className="num">USD</th><th>Priced</th></tr></thead>
                  <tbody>
                    {data.prices.map((p) => (
                      <tr key={p.networkId + p.token + p.provider}>
                        <td data-label="Asset" className="mono text-[11px]">{p.networkId} {p.token.slice(0, 10)}</td>
                        <td data-label="Source">{p.provider}</td>
                        <td data-label="USD" className="num mono">{p.price === null ? "not listed" : p.price.toPrecision(6)}{p.stale && <span className="text-amber-400"> rejected</span>}</td>
                        <td data-label="Priced">{p.price === null ? "—" : timeAgo(p.priceAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function Chart({ hourly, now }: { hourly: Data["hourly"]; now: number }) {
  if (!hourly.length) return <p className="text-[12px] text-[var(--text-muted)]">No requests recorded.</p>;
  const providers = [...new Set(hourly.map((h) => h.provider))];
  const end = Math.floor(now / 3_600_000) * 3600;
  const hours = Array.from({ length: 24 }, (_, i) => end - (23 - i) * 3600);
  const totals = hours.map((h) => hourly.filter((x) => x.hour === h).reduce((a, x) => a + x.n, 0));
  const max = Math.max(1, ...totals);
  return (
    <figure>
      <div className="flex h-32 items-end gap-1" role="img" aria-label={`Hourly API requests, peak ${max}`}>
        {hours.map((hour, i) => (
          <div key={hour} className="flex h-full flex-1 flex-col justify-end" title={`${new Date(hour * 1000).getHours()}:00 · ${totals[i]} requests`}>
            {hourly.filter((x) => x.hour === hour).map((x) => (
              <div key={x.provider} style={{ height: `${(x.n / max) * 100}%`, background: CHART_COLORS[providers.indexOf(x.provider) % CHART_COLORS.length] }} />
            ))}
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
        {providers.map((p, i) => <span key={p} className="flex items-center gap-1"><span className="h-2 w-2" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />{p}</span>)}
        <span>peak {formatNumber(max)}/hour</span>
      </figcaption>
    </figure>
  );
}

type Run = (task: () => Promise<unknown>, ok: string) => Promise<void>;

function SettingsPanel({ initial, run }: { initial: Settings; run: Run }) {
  const [s, setS] = useState(initial);
  const field = (key: "dailyBudget" | "tokensPerNetwork" | "holdersPerToken", label: string, min: number, max: number) => (
    <Field label={label}>
      <input aria-label={label} className="input input-mono" type="number" min={min} max={max} value={s[key]} onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })} />
    </Field>
  );
  return (
    <Panel title="Scan configuration" subtitle="Applies to new scans" bodyClassName="p-4 space-y-3">
      {field("dailyBudget", "Global daily request budget", 1, 100000)}
      {field("tokensPerNetwork", "Tokens per network", 1, 20)}
      {field("holdersPerToken", "Holders per token (deeper reaches smaller wallets)", 10, 500)}
      <Toggle checked={s.publicScans} onChange={(publicScans) => setS({ ...s, publicScans })} label="Allow visitors to start scans" hint="Limited to 3 per hour per address and 100 per hour overall." />
      <Button variant="primary" onClick={() => run(() => api("/api/settings", { method: "POST", body: JSON.stringify({ dailyBudget: s.dailyBudget, tokensPerNetwork: s.tokensPerNetwork, holdersPerToken: s.holdersPerToken, publicScans: s.publicScans }) }), "Settings saved.")}>Save settings</Button>
    </Panel>
  );
}

function Tokens({ tokens, run }: { tokens: Data["tokens"]; run: Run }) {
  const empty = { network: "ethereum", address: "", symbol: "", decimals: 18 };
  const [form, setForm] = useState(empty);
  return (
    <Panel title="Token registry" subtitle="Holder lists that discovery reads">
      <form className="grid grid-cols-2 gap-2 p-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/tokens", { method: "POST", body: JSON.stringify(form) }); setForm(empty); }, "Token saved."); }}>
        <select aria-label="Token network" className="select" value={form.network} onChange={(e) => setForm({ ...form, network: e.target.value })}><option value="ethereum">Ethereum</option><option value="bsc">BNB Chain</option></select>
        <input aria-label="Token contract" required className="input input-mono" placeholder="0x contract" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        <input aria-label="Token symbol" required className="input" placeholder="Symbol" value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
        <div className="flex gap-2"><input aria-label="Token decimals" className="input" type="number" min={0} max={36} value={form.decimals} onChange={(e) => setForm({ ...form, decimals: Number(e.target.value) })} /><Button type="submit" size="sm">Add</Button></div>
      </form>
      <div className="max-h-56 divide-y divide-[var(--border)] overflow-y-auto border-t border-[var(--border)]">
        {tokens.map((t) => (
          <div key={t.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[12px]">
            <span className="min-w-0 truncate"><b>{t.symbol}</b> <span className="text-[var(--text-dim)]">{t.networkId}</span> <span className="mono text-[11px] text-[var(--text-dim)]">{t.tokenAddress}</span></span>
            {!t.verified && <Badge tone="red">disabled</Badge>}
            <Button size="sm" variant="danger" aria-label={`Remove ${t.symbol}`} onClick={() => { if (window.confirm(`Remove ${t.symbol}?`)) void run(() => api(`/api/tokens?id=${t.id}`, { method: "DELETE" }), "Token removed."); }}><Icon name="trash" size={11} /></Button>
          </div>
        ))}
      </div>
    </Panel>
  );
}
