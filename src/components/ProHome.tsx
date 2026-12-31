"use client";

import WalletSheet, { favKey, readFavs, type Target } from "@/components/WalletSheet";
import Link from "next/link";
import Insights from "@/components/Insights";
import { useEffect, useState } from "react";
import { api, formatUsd, rememberScan, scanAction, scanToken, useData } from "@/lib/client";

type Row = { address: string; networkId: string; totalUsd: number | null; assetCount: number; complete: boolean; legacy: boolean; checkedAt: string };
type Detail = { session: { status: string; pauseReason?: string | null; error?: string | null }; results: Row[] };

const NETWORKS = [["ethereum", "Ethereum"], ["bsc", "BNB Chain"]];
const PRESETS = [["$10K–100K", 1e4, 1e5], ["$100K–500K", 1e5, 5e5], ["$500K–5M", 5e5, 5e6], ["$5M+", 5e6, 1e9]] as const;
const LIVE = ["queued", "running", "paused", "interrupted"];
const scanUrl = (r: Row) => `https://${r.networkId === "bsc" ? "bscscan.com" : "etherscan.io"}/address/${r.address}`;
const card = { background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 18, padding: 16 };
const input = { ...card, padding: "10px 12px", borderRadius: 10, width: "100%", color: "var(--text)" };
const grid = (min: number) => ({ display: "grid", gap: 12, gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))` });

export default function ProHome() {
  const [network, setNetwork] = useState("ethereum");
  const [min, setMin] = useState("100000");
  const [max, setMax] = useState("500000");
  const [id, setId] = useState<number | null>(null);
  const [range, setRange] = useState([100000, 500000]);
  const [open, setOpen] = useState<Target | null>(null);
  const [favs, setFavs] = useState<Record<string, string>>({});
  useEffect(() => { queueMicrotask(() => setFavs(readFavs())); }, []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [ascending, setAscending] = useState(false);

  const { data, error } = useData<Detail>(id ? `/api/scans/${id}` : null, (d) => (!d || LIVE.includes(d.session.status) ? 4000 : 0));
  const status = id ? (data?.session.status ?? "queued") : "ready";
  const found = (data?.results ?? []).filter((r) => !r.legacy && r.totalUsd !== null);
  const rows = found
    .filter((r) => r.address.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (ascending ? 1 : -1) * (a.totalUsd! - b.totalUsd!));
  const total = found.reduce((sum, r) => sum + r.totalUsd!, 0);

  const live = id !== null && LIVE.includes(status);
  useEffect(() => {
    const token = id === null ? null : scanToken(id);
    if (!live || !token) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const step = async () => {
      try {
        await api(`/api/scans/${id}`, { method: "POST", headers: { "x-scan-token": token }, body: JSON.stringify({ action: "step" }) });
      } catch (e) {
        if (!stopped) setMessage((e as Error).message);
      }
      if (!stopped) timer = setTimeout(step, 5000);
    };
    void step();
    return () => { stopped = true; clearTimeout(timer); };
  }, [id, live]);

  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    queueMicrotask(() => { try { setLast(Number(localStorage.getItem("wh:last")) || null); } catch { /* storage blocked */ } });
  }, []);

  async function search() {
    if (!(Number(max) > Number(min) && Number(min) >= 0)) return setMessage("Maximum must be greater than minimum.");
    setBusy(true);
    setMessage("");
    try {
      const res = await api<{ sessionId: number; controlToken: string | null }>("/api/scans", {
        method: "POST",
        body: JSON.stringify({ minValue: Number(min), maxValue: Number(max), networks: [network], maxResults: 50 }),
      });
      rememberScan(res.sessionId, res.controlToken);
      setRange([Number(min), Number(max)]);
      setId(res.sessionId);
      try { localStorage.setItem("wh:last", String(res.sessionId)); } catch { /* storage blocked */ }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const csv = ["address,network,verified_usd,assets,complete,checked_at", ...rows.map((r) => [r.address, r.networkId, r.totalUsd, r.assetCount, r.complete, r.checkedAt].join(","))].join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = `wallets-scan-${id}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <main className="hx" dir="ltr" style={{ maxWidth: 1200, margin: "0 auto", padding: "32px 16px", display: "grid", gap: 20 }}>
      <header style={{ display: "flex", gap: 16, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&display=swap" precedence="default" />
        <div>
          <small style={{ color: "var(--text-muted)" }}>On-chain intelligence</small>
          <h1>Wallet Hunter</h1>
          <p style={{ color: "var(--text-muted)" }}>Trace public wallets by verified portfolio value.</p>
        </div>
        <div className={status === "queued" || status === "running" ? "radar on" : "radar"} aria-hidden="true" />
      </header>

      <section style={{ ...card, display: "grid", gap: 14 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {NETWORKS.map(([key, label]) => (
            <button key={key} className="btn" aria-pressed={network === key} style={network === key ? { borderColor: "var(--emerald)", color: "var(--emerald-bright)" } : undefined} onClick={() => setNetwork(key)}>{label}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {PRESETS.map(([label, a, b]) => (
            <button key={label} className="btn btn-sm" onClick={() => { setMin(String(a)); setMax(String(b)); }}>{label}</button>
          ))}
        </div>
        <div style={grid(220)}>
          <label>Minimum value (USD)<input style={input} type="number" min="0" value={min} onChange={(e) => setMin(e.target.value)} /></label>
          <label>Maximum value (USD)<input style={input} type="number" min="0" value={max} onChange={(e) => setMax(e.target.value)} /></label>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" disabled={busy} onClick={search} style={{ background: "var(--emerald-dim)", flex: 1 }}>{busy ? "Starting…" : "Start scan"}</button>
          {id && LIVE.includes(status) && scanToken(id) && (
            <button className="btn" onClick={() => scanAction(id, "cancel").catch((e: Error) => setMessage(e.message))}>Stop</button>
          )}
        </div>
        {!id && last && <button className="btn" onClick={() => setId(last)}>Continue last scan</button>}
        {(message || error) && <p role="alert" style={{ color: "var(--red)" }}>{message || error}</p>}
      </section>

      <section style={grid(160)}>
        {[["Status", status], ["Wallets found", found.length], ["Combined value", found.length ? formatUsd(total) : "—"], ["Largest wallet", found.length ? formatUsd(Math.max(...found.map((r) => r.totalUsd!))) : "—"]].map(([label, value]) => (
          <div key={label} style={card}><small style={{ color: "var(--text-muted)" }}>{label}</small><div style={{ fontSize: 22, fontWeight: 600 }}>{value}</div></div>
        ))}
      </section>

      {(data?.session.pauseReason || data?.session.error) && <p style={{ color: "var(--amber)" }}>{data.session.pauseReason || data.session.error}</p>}

      <Insights rows={found} min={range[0]} max={range[1]} status={status} />

      <section style={{ ...card, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input aria-label="Search address" placeholder="Search address…" style={{ ...input, flex: "1 1 200px", width: "auto" }} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn" onClick={() => setAscending(!ascending)}>Value {ascending ? "↑" : "↓"}</button>
          <button className="btn" disabled={!rows.length} onClick={exportCsv}>Export CSV</button>
          <Link className="btn" href="/scans">History</Link>
        </div>
        {!rows.length && <p style={{ color: "var(--text-muted)", textAlign: "center", padding: 24 }}>{!id ? "Choose a network and range, then press Start scan." : LIVE.includes(status) ? "Searching… verified wallets will appear here." : "No matching wallets to show."}</p>}
        {rows.map((r) => (
          <div key={r.address} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <button onClick={() => setOpen(r)} style={{ textAlign: "left",  flex: "1 1 260px", fontFamily: "monospace", wordBreak: "break-all" }}>{r.address}</button>
            <strong style={{ color: "var(--emerald-bright)" }}>{formatUsd(r.totalUsd!)}</strong>
            <small>{r.assetCount} assets · {r.complete ? "complete" : "partial"}</small>
            <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(r.address).then(() => setMessage(""), () => setMessage("Copy failed."))}>Copy</button>
            <a className="btn btn-sm" href={scanUrl(r)} target="_blank" rel="noreferrer">Explorer</a>
          </div>
        ))}
      </section>
      {Object.keys(favs).length > 0 && (
        <section style={{ ...card, display: "grid", gap: 8 }}>
          <h2>Favorites</h2>
          {Object.entries(favs).map(([k, note]) => {
            const [networkId, address] = k.split("/");
            return <button key={k} className="btn" style={{ overflowWrap: "anywhere" }} onClick={() => setOpen({ networkId, address })}>{note || address}</button>;
          })}
        </section>
      )}
      {open && <WalletSheet key={favKey(open)} target={open} onClose={() => setOpen(null)} onFavs={setFavs} />}
    </main>
  );
}
