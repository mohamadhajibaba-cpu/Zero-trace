"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, formatUsd } from "@/lib/client";

export type Target = { address: string; networkId: string };
type Detail = { balance: { totalUsd: number | null; fetchedAt: string }; assets: { id: number; symbol: string; usdValue: number | null; excluded: boolean }[]; explorerUrl: string };
export const favKey = (t: Target) => `${t.networkId}/${t.address}`;
export function readFavs(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem("wh:fav") || "{}"); } catch { return {}; }
}
const COLORS = ["#5ee7ff", "#a78bfa", "#2dff9a", "#ffc857", "#ff6b9a", "#6f7bd9"];

export default function WalletSheet({ target, onClose, onFavs }: { target: Target; onClose: () => void; onFavs: (f: Record<string, string>) => void }) {
  const key = favKey(target);
  const [data, setData] = useState<Detail | null>(null);
  const [message, setMessage] = useState("Loading…");
  const [qr, setQr] = useState("");
  const [favs, setFavs] = useState(readFavs);
  const [busy, setBusy] = useState(false);
  const url = `/api/wallets/${key}`;
  const load = useCallback(() => api<Detail>(url).then((d) => { setData(d); setMessage(""); }, (e: Error) => setMessage(e.message)), [url]);
  useEffect(() => { void load(); }, [load]);

  function save(next: Record<string, string>) {
    setFavs(next);
    onFavs(next);
    try { localStorage.setItem("wh:fav", JSON.stringify(next)); } catch { setMessage("This browser blocked saving."); }
  }
  async function refresh() {
    setBusy(true);
    setMessage("Checking balances…");
    try { await api(url, { method: "POST", body: "{}" }); await load(); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  async function share() {
    const link = `${window.location.origin}/wallets/${key}`;
    try {
      if (navigator.share) await navigator.share({ url: link });
      else { await navigator.clipboard.writeText(link); setMessage("Link copied."); }
    } catch { /* share dialog closed */ }
  }

  const assets = (data?.assets ?? []).filter((a) => !a.excluded && a.usdValue);
  const total = assets.reduce((s, a) => s + a.usdValue!, 0);
  const slices = assets.map((a, i) => {
    const before = assets.slice(0, i).reduce((s, x) => s + x.usdValue!, 0);
    return `${COLORS[Math.min(i, 5)]} ${(100 * before) / total}% ${(100 * (before + a.usdValue!)) / total}%`;
  });

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Wallet details" onClick={(e) => e.stopPropagation()}>
        <button className="btn" onClick={onClose}>Close</button>
        <code>{target.address}</code>
        {data && <h2>{data.balance.totalUsd === null ? "Unverified" : formatUsd(data.balance.totalUsd)}</h2>}
        {data && <small>Last checked {new Date(data.balance.fetchedAt).toLocaleString("en-US")}</small>}
        {message && <p role="status">{message}</p>}
        <div className="acts">
          <button className="btn" onClick={() => navigator.clipboard.writeText(target.address).then(() => setMessage("Address copied."), () => setMessage("Copy failed."))}>Copy</button>
          <button className="btn" onClick={() => (qr ? setQr("") : QRCode.toDataURL(target.address, { margin: 2 }).then(setQr))}>QR code</button>
          {data && <a className="btn" href={data.explorerUrl} target="_blank" rel="noreferrer">Explorer</a>}
          <button className="btn" onClick={() => { const next = { ...favs }; if (key in next) delete next[key]; else next[key] = ""; save(next); }}>{key in favs ? "★ Saved" : "☆ Save"}</button>
          <button className="btn" onClick={share}>Share</button>
          <button className="btn" disabled={busy} onClick={refresh}>Refresh value</button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {qr && <img src={qr} alt="QR code of the address" width={180} height={180} />}
        {key in favs && <input placeholder="Private note" aria-label="Private note" value={favs[key]} onChange={(e) => save({ ...favs, [key]: e.target.value })} />}
        {total > 0 && <div className="donut" style={{ background: `conic-gradient(${slices.join(",")})` }} aria-hidden="true" />}
        {assets.map((a, i) => (
          <div key={a.id} className="asset"><span><i style={{ background: COLORS[Math.min(i, 5)] }} />{a.symbol}</span><b>{formatUsd(a.usdValue!)}</b></div>
        ))}
      </div>
    </div>
  );
}
