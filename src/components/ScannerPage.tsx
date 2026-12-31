"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  api, explorer, rememberScan, scanAction, scanToken, useAdmin, PROVIDER_TONE, formatDateTime, formatDuration,
  formatNumber, formatQuantity, formatTime, formatUsd, resumable, timeAgo, useData,
  STATUS_TONE, type NetworkInfo, type ResultRow, type ScanDetail, type ScanSession,
} from "@/lib/client";
import {
  AddressText, Badge, Button, CopyButton, EmptyState, ExplorerLink, Field, Icon, Pagination, Panel,
  ProgressBar, Spinner, Stat, StatGrid,
} from "./terminal";
import { WalletDetail, type WalletTarget } from "./WalletDetail";

interface Config {
  networks: NetworkInfo[];
  publicScans: boolean;
  sharedKey: boolean;
}

export default function ScannerPage() {
  const router = useRouter();
  // Only a scan the visitor explicitly asked for is opened. Nothing is ever
  // auto-selected from history, so a previous scan can never appear as a new one.
  const requestedId = Number(useSearchParams().get("scan")) || null;
  const config = useData<Config>("/api/config");
  const [startedByMe, setStartedByMe] = useState<number | null>(null);
  // Poll only while the opened scan can still change; a stored scan is read once.
  const detail = useData<ScanDetail>(requestedId ? `/api/scans/${requestedId}` : null, (data) => {
    const status = data?.session.status;
    return status === "running" || status === "queued" ? 2000 : status === "paused" ? 30000 : 0;
  });
  // History is a separate, one-off read: it never becomes the active session.
  const history = useData<{ sessions: ScanSession[]; pagination: { total: number } }>(
    requestedId ? null : "/api/scans?pageSize=3",
    0,
  );

  const [form, setForm] = useState({ minValue: "100000", maxValue: "500000", maxResults: 10, networks: ["ethereum", "bsc"], maxCandidates: "" });
  const { admin } = useAdmin();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletTarget | null>(null);
  const scanId = requestedId;

  const networks = config.data?.networks ?? [];
  const chosen = form.networks.filter((id) => networks.find((n) => n.id === id)?.available);
  const session = detail.data?.session;
  const min = Number(form.minValue);
  const max = Number(form.maxValue);
  const invalid = !(min >= 0 && max > min) ? "Maximum must be greater than minimum." : !chosen.length ? "Select an available network." : null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      detail.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    run(async () => {
      setNotice(null);
      const data = await api<{ sessionId: number; duplicate: boolean; controlToken: string | null }>("/api/scans", {
        method: "POST",
        body: JSON.stringify({
          minValue: min, maxValue: max, maxResults: form.maxResults, networks: chosen,
          maxCandidates: Number(form.maxCandidates) || 0,
        }),
      });
      rememberScan(data.sessionId, data.controlToken);
      if (data.duplicate) {
        // An identical scan already exists: it is opened as stored history, never as a new scan.
        setStartedByMe(null);
        setNotice(`An identical scan (#${data.sessionId}) already exists, so no duplicate was created. You are looking at that stored scan.`);
      } else {
        setStartedByMe(data.sessionId);
        setNotice(null);
      }
      router.push(`/?scan=${data.sessionId}`);
    });
  const act = (action: "cancel" | "resume") => run(() => scanAction(scanId!, action));
  const canControl = admin || Boolean(scanId && scanToken(scanId));
  const closed = config.data?.publicScans === false && !admin;

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-[26px] font-semibold tracking-tight">Wallet discovery</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-[var(--text-muted)]">
          Finds wallets among the top holders of selected tokens and verifies their value with free data sources. It does not search the whole chain.
        </p>
      </header>

      {(error || detail.error || config.error) && (
        <div role="alert" className="rounded-lg border border-red-900 bg-red-950/40 px-4 py-3 text-[13px] text-red-200">
          {error ?? detail.error ?? config.error}
        </div>
      )}

      <Panel title="New scan" bodyClassName="p-4">
        <form
          className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_auto_1fr_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid) void start();
          }}
        >
          <fieldset>
            <legend className="label">Networks</legend>
            <div className="flex flex-wrap gap-2">
              {config.loading && <div className="skeleton h-9 w-40" />}
              {networks.filter((n) => n.supported).map((n) => (
                <label key={n.id} className={`btn ${chosen.includes(n.id) ? "border-emerald-600" : ""}`} title={n.available ? `Discovery: ${n.discoverySources.join(", ")}` : "Needs an Ethplorer key"}>
                  <input
                    type="checkbox"
                    className="accent-emerald-500"
                    disabled={!n.available}
                    checked={chosen.includes(n.id)}
                    onChange={(e) => setForm({ ...form, networks: e.target.checked ? [...form.networks, n.id] : form.networks.filter((id) => id !== n.id) })}
                  />
                  {n.shortName}
                  <span className="text-[10px] text-[var(--text-dim)]">{n.available ? n.discoverySources.join("+") : "unavailable"}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Minimum USD">
            <input aria-label="Minimum USD" className="input input-mono" type="number" min={0} value={form.minValue} onChange={(e) => setForm({ ...form, minValue: e.target.value })} />
          </Field>
          <Field label="Maximum USD">
            <input aria-label="Maximum USD" className="input input-mono" type="number" min={0} value={form.maxValue} onChange={(e) => setForm({ ...form, maxValue: e.target.value })} />
          </Field>
          <Field label="Results">
            <select aria-label="Results" className="select" value={form.maxResults} onChange={(e) => setForm({ ...form, maxResults: Number(e.target.value) })}>
              {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="Candidate limit">
            <input aria-label="Candidate limit" className="input input-mono" type="number" min={0} placeholder="No limit" value={form.maxCandidates} onChange={(e) => setForm({ ...form, maxCandidates: e.target.value })} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || Boolean(invalid) || !config.data || closed}>
            {busy ? <Spinner /> : <Icon name="play" size={13} />} Start Scan
          </Button>
        </form>
        <div className="mt-2 text-[12px] text-[var(--text-dim)]">
          {config.data && invalid ? <span className="text-amber-400">{invalid} </span> : null}
          {closed && "The administrator has turned off public scanning. Existing results remain visible. "}
          {config.data?.sharedKey &&
            "Shared free key: 100 requests/hour, 1,000/day. Large scans pause and resume on their own."}
        </div>
      </Panel>

      {notice && <div role="status" className="panel px-4 py-3 text-[13px]">{notice}</div>}
      <ProviderStrip />

      {!scanId && (
        <Panel title="Scanner" subtitle="No scan has been started from this page">
          <EmptyState
            icon={<Icon name="scan" size={30} />}
            title="No scan running"
            description="Set a USD range and press Start Scan. No scan starts on page load. Results from earlier scans are kept in History and are never shown here as new."
          />
        </Panel>
      )}

      {scanId && detail.loading && <div className="skeleton h-64 w-full" />}
      {scanId && detail.error && !detail.data && (
        <Panel>
          <EmptyState
            icon={<Icon name="alert" size={28} />}
            title={`Scan #${scanId} could not be opened`}
            description={detail.error}
            action={
              <Link className="btn btn-sm" href="/scans">
                <Icon name="history" size={13} /> Open History
              </Link>
            }
          />
        </Panel>
      )}
      {session && detail.data && (
        <>
          <ScanStatusPanel
            detail={detail.data}
            busy={busy}
            onAct={act}
            canControl={canControl}
            fresh={startedByMe === session.id}
          />
          <Results key={session.id} session={session} rows={detail.data.results} onOpen={setWallet} />
          <Candidates key={`c${session.id}`} scanId={session.id} live={session.status === "running"} />
        </>
      )}

      {!scanId && (history.data?.sessions.length ?? 0) > 0 && (
        <Panel
          title="Previous scans"
          subtitle="Stored history, kept separate from the scanner session"
          action={
            <Link className="btn btn-sm" href="/scans">
              <Icon name="history" size={13} /> All scans ({history.data?.pagination.total ?? 0})
            </Link>
          }
          bodyClassName="p-0"
        >
          <table className="table cards">
            <thead>
              <tr><th>Scan</th><th>Status</th><th>Started</th><th>Range</th><th className="num">Qualifying</th><th /></tr>
            </thead>
            <tbody>
              {history.data!.sessions.map((s) => (
                <tr key={s.id}>
                  <td data-label="Scan" className="mono">#{s.id}</td>
                  <td data-label="Status"><Badge tone={STATUS_TONE[s.status]}>{s.status.toUpperCase()}</Badge></td>
                  <td data-label="Started">{formatDateTime(s.startedAt ?? s.createdAt)}</td>
                  <td data-label="Range" className="mono text-[12px]">
                    {formatUsd(s.config.minValue)} – {formatUsd(s.config.maxValue)}
                  </td>
                  <td data-label="Qualifying" className="num">{formatNumber(s.stats?.qualifying ?? 0)}</td>
                  <td data-label="Open" className="text-right">
                    <Link className="btn btn-sm" href={`/?scan=${s.id}`}>Open</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      <WalletDetail target={wallet} onClose={() => setWallet(null)} />
    </div>
  );
}

function ScanStatusPanel({
  detail, busy, onAct, canControl, fresh,
}: {
  detail: ScanDetail;
  busy: boolean;
  canControl: boolean;
  fresh: boolean;
  onAct: (a: "cancel" | "resume") => void;
}) {
  const { session, pauses, budget, serverTime } = detail;
  const s = session.stats!;
  const processed = s.processed ?? Math.max(0, s.unique - s.remaining);
  const active = ["queued", "running", "paused"].includes(session.status);
  const elapsed = session.startedAt
    ? new Date(session.finishedAt ?? serverTime).getTime() - new Date(session.startedAt).getTime()
    : 0;
  const note = session.status === "paused" ? session.pauseReason : session.error ?? session.progress.message;

  const live = ["queued", "running", "paused"].includes(session.status);

  return (
    <Panel
      title={`Scan #${session.id}`}
      subtitle={`${session.config.networks.join(" + ")} · ${formatUsd(session.config.minValue)} – ${formatUsd(session.config.maxValue)} · top ${session.config.maxResults}`}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Badge tone={STATUS_TONE[session.status]}>{session.status.toUpperCase()}</Badge>
          {canControl && active && <Button size="sm" variant="danger" disabled={busy} onClick={() => onAct("cancel")}>Cancel</Button>}
          {canControl && resumable(session) && <Button size="sm" variant="primary" disabled={busy} onClick={() => onAct("resume")}>{session.status === "completed" ? "Re-verify scan" : "Resume"}</Button>}
        </div>
      }
      bodyClassName="p-4 space-y-4"
    >
      <dl className="grid gap-x-6 gap-y-1 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex gap-2">
          <dt className="text-[var(--text-dim)]">Scan ID</dt>
          <dd className="mono text-[var(--text)]">#{session.id}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[var(--text-dim)]">Started</dt>
          <dd className="text-[var(--text)]">{formatDateTime(session.startedAt ?? session.createdAt)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[var(--text-dim)]">Status</dt>
          <dd><Badge tone={STATUS_TONE[session.status]}>{session.status.toUpperCase()}</Badge></dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[var(--text-dim)]">Finished</dt>
          <dd className="text-[var(--text)]">{session.finishedAt ? formatDateTime(session.finishedAt) : "\u2014"}</dd>
        </div>
      </dl>

      {!fresh && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
          Stored scan #{session.id}, started {formatDateTime(session.startedAt ?? session.createdAt)} {"\u00b7"} status{" "}
          <span className="text-[var(--text)]">{session.status}</span>. These are the results of that scan, not of a new one.{" "}
          <Link className="underline" href="/scans">Open History</Link>
        </div>
      )}

      <ol className="stepper" aria-label="Scan stages">
        {["Holder discovery", "Balance verification", "Complete"].map((label, i) => {
          const at = session.status === "completed" ? 3 : s.analyzed + s.excluded + s.unverified > 0 ? 1 : 0;
          return <li key={label} className={i < at ? "done" : i === at ? "current" : ""} aria-current={i === at ? "step" : undefined}><span>{i < at ? "✓" : i + 1}</span>{label}</li>;
        })}
      </ol>
      <div aria-live="polite" className="text-[13px]">
        {note ?? (session.status === "queued" ? "Waiting for the worker." : "")}
        {session.status === "paused" && session.resumeAt && (
          <span className="text-amber-400"> Resumes automatically after {formatTime(session.resumeAt)}.</span>
        )}
      </div>
      <div>
        <ProgressBar value={processed} max={s.unique || 1} />
        <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-[12px] text-[var(--text-muted)]">
          <span>{s.unique ? `${formatNumber(processed)} of ${formatNumber(s.unique)} candidates processed (${Math.floor((processed / s.unique) * 100)}%)` : "No candidates queued yet"}</span>
          <span>{formatDuration(elapsed)} since first start · updated {timeAgo(session.heartbeatAt ?? session.updatedAt)}</span>
        </div>
      </div>
      <StatGrid>
        <Stat label="Holder records" value={formatNumber(s.holderRecords)} />
        <Stat label="Unique candidates" value={formatNumber(s.unique)} hint={`${s.holderIndexed} holder-indexed · ${s.transferDerived} transfer sample`} />
        <Stat label="Queued" value={formatNumber(s.queued + s.processing)} />
        <Stat label="Processed" value={formatNumber(s.processed)} />
        <Stat label="Analyzed" value={formatNumber(s.analyzed)} />
        <Stat label="Verified" value={formatNumber(s.verified)} tone="emerald" />
        <Stat label="Undetermined" value={formatNumber(s.incomplete)} tone="amber" hint="cannot confirm the range yet" />
        <Stat label="Unverified (errors)" value={formatNumber(s.unverified)} tone={s.unverified ? "red" : undefined} />
        <Stat label="Excluded" value={formatNumber(s.excluded)} />
        <Stat label="Unpriced assets" value={formatNumber(s.unpricedAssets)} />
        <Stat label="Remaining" value={formatNumber(s.remaining)} tone={s.remaining ? "amber" : undefined} hint={s.repricing ? `${s.repricing} already classified, queued for re-pricing` : undefined} />
        <Stat label="Qualifying" value={formatNumber(s.qualifying)} tone="emerald" hint={s.historicalQualifying ? `${s.historicalQualifying} historical (unverified)` : undefined} />
      </StatGrid>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)]">
        <span>This scan: {formatNumber(s.requests)} requests</span>
        <span>· All scans, last 24h: {formatNumber(budget.usedToday)} of {formatNumber(budget.daily)} budget</span>
        {(session.progress.discoverySources ?? []).map((d) => (
          <Badge key={d.provider} tone={d.ok ? "emerald" : "red"}>
            <span title={d.error}>{d.provider}: {d.ok ? `${d.count} holders (last token)` : "unavailable"}</span>
          </Badge>
        ))}
      </div>
      {pauses.map((p) => (
        <div key={p.provider} className="rounded-lg border border-amber-900 bg-amber-950/30 px-3 py-2 text-[12px] text-amber-200">
          {p.provider} is cooling down until {formatTime(p.until)} ({p.reason}).
        </div>
      ))}
    </Panel>
  );
}

function Results({ session, rows, onOpen }: { session: ScanSession; rows: ResultRow[]; onOpen: (t: WalletTarget) => void }) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"rank" | "value" | "assets" | "updated">("rank");
  const [page, setPage] = useState(1);
  const [network, setNetwork] = useState("");
  const [quality, setQuality] = useState("");
  const [atLeast, setAtLeast] = useState("");
  const filtered = rows
    .filter((r) => r.address.toLowerCase().includes(search.trim().toLowerCase()))
    .filter((r) => !network || r.networkId === network)
    .filter((r) => !quality || (quality === "full") === (r.complete && !r.unpricedAssets))
    .filter((r) => (r.totalUsd ?? 0) >= (Number(atLeast) || 0))
    .sort((a, b) =>
      sort === "rank" ? (a.rank ?? 9999) - (b.rank ?? 9999) : sort === "value" ? (a.totalUsd ?? 0) - (b.totalUsd ?? 0)
        : sort === "assets" ? b.verifiedAssets - a.verifiedAssets : Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const current = Math.min(page, pages);
  const s = session.stats!;
  const unfinished = s.remaining + s.incomplete + s.unverified;

  return (
    <Panel
      title="Qualifying wallets"
      subtitle={`${s.qualifying} current verified · ${s.historicalQualifying ?? 0} historical estimates (not ranked)`}
      action={
        <div className="flex flex-wrap justify-end gap-2">
          <select aria-label="Filter by network" className="select w-36" value={network} onChange={(e) => { setNetwork(e.target.value); setPage(1); }}>
            <option value="">All networks</option><option value="ethereum">Ethereum</option><option value="bsc">BNB Chain</option>
          </select>
          <select aria-label="Filter by completeness" className="select w-40" value={quality} onChange={(e) => { setQuality(e.target.value); setPage(1); }}>
            <option value="">Any completeness</option><option value="full">Fully priced</option><option value="partial">Has gaps</option>
          </select>
          <input aria-label="Minimum value filter" type="number" min={0} className="input w-32" placeholder="Min USD" value={atLeast} onChange={(e) => { setAtLeast(e.target.value); setPage(1); }} />
          <input aria-label="Search address" className="input w-40" placeholder="Search address" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <select aria-label="Sort results" className="select w-36" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="rank">Highest value</option>
            <option value="value">Lowest value</option>
            <option value="assets">Most assets</option>
            <option value="updated">Newest check</option>
          </select>
        </div>
      }
    >
      {!filtered.length ? (
        <EmptyState
          icon={<Icon name="wallet" size={28} />}
          title={rows.length ? "No wallet matches these filters" : unfinished ? "No qualifying wallet yet: the scan is incomplete" : s.unique ? "No candidate qualified" : "Nothing to show yet"}
          description={rows.length ? undefined : unfinished
            ? `${s.remaining} candidates are not processed, ${s.incomplete} are incomplete and ${s.unverified} failed. This is not a zero result.`
            : s.unique ? `All ${s.unique} candidates were processed: ${s.belowRange} below range, ${s.aboveRange} above, ${s.excluded} excluded.` : undefined}
        />
      ) : (
        <table className="table cards">
          <thead>
            <tr>
              <th>Rank</th><th>Wallet</th><th>Network</th><th className="num">Verified USD</th><th className="num">Native</th>
              <th className="num">Verified assets</th><th>Status</th><th>Source</th><th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice((current - 1) * 10, current * 10).map((r) => (
              <tr key={`${r.networkId}${r.address}`}>
                <td data-label="Rank">{r.rank ?? "—"}</td>
                <td data-label="Wallet">
                  <span className="inline-flex items-center gap-1.5">
                    <button className="cursor-pointer underline decoration-dotted" onClick={() => onOpen({ network: r.networkId, address: r.address })}>
                      <AddressText address={r.address} />
                    </button>
                    <CopyButton value={r.address} label="" />
                    <ExplorerLink href={explorer(r.networkId, r.address)} />
                  </span>
                </td>
                <td data-label="Network">{r.networkId === "bsc" ? "BNB Chain" : "Ethereum"}</td>
                <td data-label="Verified USD" className="num mono font-semibold text-emerald-400">{r.legacy ? <span title="Legacy estimate; not verified by current model">—<small className="block text-[10px] text-amber-400">Legacy {formatUsd(r.historicalUsd)}</small></span> : formatUsd(r.totalUsd)}</td>
                <td data-label="Native" className="num mono">{formatQuantity(r.nativeQuantity, 4)} {r.nativeSymbol}</td>
                <td data-label="Verified assets" className="num">{r.legacy ? `—/${r.assetCount}` : `${r.verifiedAssets}/${r.assetCount}`}</td>
                <td data-label="Status">
                  <span className="inline-flex flex-wrap justify-end gap-1">
                    <Badge tone={r.complete ? "emerald" : "amber"}>{r.legacy ? "Legacy snapshot" : r.complete ? "Fully priced" : "Partial pricing"}</Badge>
                    {r.unpricedAssets > 0 && <Badge tone="amber">{r.unpricedAssets} unpriced</Badge>}
                    {r.explorerPriced > 0 && <Badge tone="blue">{r.explorerPriced} explorer-priced</Badge>}
                    {r.legacy && <Badge tone="amber">Not verified</Badge>}
                  </span>
                </td>
                <td data-label="Source">
                  <Badge tone={r.method === "transfer-derived" ? "blue" : "muted"}>
                    {r.method === "transfer-derived" ? "Transfer sample" : `Holder: ${[...new Set((r.sources ?? []).map((x) => x.symbol))].join(", ")}`}
                  </Badge>
                </td>
                <td data-label="Updated">{timeAgo(r.checkedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pagination page={current} totalPages={pages} total={filtered.length} onPage={setPage} />
    </Panel>
  );
}

/** Public, secret-free provider health. */
function ProviderStrip() {
  const { data, error } = useData<{ providers: Array<{ id: string; name: string; state: string; until: string | null; verified: Record<string, string[]> }> }>("/api/status", 15000);
  if (error) return <div role="alert" className="text-[12px] text-red-300">Provider health unavailable: {error}</div>;
  if (!data?.providers.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Data provider health">
      <span className="label !mb-0">Data providers</span>
      {data.providers.map((p) => (
        <Badge key={p.id} tone={PROVIDER_TONE[p.state]}>
          <span title={Object.entries(p.verified).filter(([, n]) => n.length).map(([k, n]) => `${k}: ${n.join(", ")}`).join(" · ")}>
            {p.name}: {p.state}{p.state === "rate-limited" && p.until ? ` until ${formatTime(p.until)}` : ""}
          </span>
        </Badge>
      ))}
    </div>
  );
}

interface CandidateRow { address: string; networkId: string; status: string; outcome: string | null; reason: string | null; totalUsd: number | null; method: string }

function Candidates({ scanId, live }: { scanId: number; live: boolean }) {
  const [view, setView] = useState("all");
  const [page, setPage] = useState(1);
  const { data } = useData<{ rows: CandidateRow[]; pagination: { page: number; total: number; totalPages: number } }>(
    `/api/scans/${scanId}/candidates?view=${view}&page=${page}&pageSize=10`, live ? 5000 : 0);
  return (
    <Panel
      title="Candidate outcomes"
      subtitle="Why wallets were excluded, incomplete, unverified or still waiting"
      action={
        <select aria-label="Filter outcomes" className="select w-44" value={view} onChange={(e) => { setView(e.target.value); setPage(1); }}>
          {[["all", "All with outcome"], ["incomplete", "Incomplete"], ["unverified", "Unverified"], ["excluded", "Excluded"], ["above_range", "Above range"], ["below_range", "Below range"], ["waiting", "Waiting"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      }
    >
      {!data?.rows.length ? (
        <EmptyState title={data ? "No candidates in this group" : "Loading…"} />
      ) : (
        <table className="table cards">
          <thead><tr><th>Wallet</th><th>Network</th><th>Outcome</th><th className="num">Verified USD</th><th>Reason</th></tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.networkId + r.address}>
                <td data-label="Wallet"><ExplorerLink href={explorer(r.networkId, r.address)}><AddressText address={r.address} /></ExplorerLink></td>
                <td data-label="Network">{r.networkId}</td>
                <td data-label="Outcome">{(r.outcome ?? r.status).replace("_", " ")}</td>
                <td data-label="Verified USD" className="num mono">{r.totalUsd === null ? "—" : formatUsd(r.totalUsd)}</td>
                <td data-label="Reason" className="text-[12px] text-[var(--text-muted)]">{r.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} total={data.pagination.total} onPage={setPage} />}
    </Panel>
  );
}
