"use client";

import Link from "next/link";
import { useState } from "react";
import { api, explorer, formatQuantity, formatUsd, timeAgo, useData } from "@/lib/client";
import { Badge, Button, CHART_COLORS, ChartLegend, CopyButton, DonutChart, EmptyState, ExplorerLink, Icon, Modal, Spinner, Stat, StatGrid } from "./terminal";

export interface WalletTarget { network: string; address: string }

interface Detail {
  balance: {
    nativeSymbol: string; nativeQuantity: string; nativeUsd: number | null; totalUsd: number | null; unverifiedUsd: number;
    pricedCount: number; unpricedCount: number; excludedCount: number; provider: string; complete: boolean;
    incompleteReasons: string[] | null; explorerPriced: number; fetchedAt: string; pricingModel: number; historicalUsd: number | null;
  };
  assets: Array<{
    id: number; symbol: string; name: string | null; quantity: string; usdPrice: number | null; usdValue: number | null; historicalUsdValue: number | null;
    excluded: boolean; exclusionReason: string | null; priceProvider: string | null; priceFetchedAt: string | null;
    priceConfidence: "dated" | "cross-checked" | "explorer" | "none" | null;
  }>;
}

export function WalletDetail({ target, onClose }: { target: WalletTarget | null; onClose: () => void }) {
  return (
    <Modal open={Boolean(target)} onClose={onClose} labelledBy="wallet-title">
      {target && <WalletBody key={target.network + target.address} target={target} onClose={onClose} />}
    </Modal>
  );
}

export function WalletBody({ target, onClose }: { target: WalletTarget; onClose?: () => void }) {
  const url = `/api/wallets/${target.network}/${target.address}`;
  const { data, error, loading, reload } = useData<Detail>(url);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [showExcluded, setShowExcluded] = useState(false);
  const refresh = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await api(url, { method: "POST" });
      reload();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Refresh failed");
    } finally {
      setBusy(false);
    }
  };
  const b = data?.balance;
  const assets = data?.assets.filter((a) => showExcluded || !a.excluded) ?? [];
  const priced = data && data.balance.pricingModel >= 4 ? data.assets.filter((a) => !a.excluded && a.usdValue !== null && a.usdValue > 0) : [];
  const rest = priced.slice(7).reduce((sum, a) => sum + (a.usdValue ?? 0), 0);
  const chart = priced.slice(0, 7).map((a, i) => ({ label: a.symbol, value: a.usdValue ?? 0, color: CHART_COLORS[i] }));
  if (rest > 0) chart.push({ label: "Other", value: rest, color: CHART_COLORS[7] });

  return (
    <div>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div className="min-w-0">
          <h2 id="wallet-title" className="text-[15px] font-semibold">
            {target.network === "bsc" ? "BNB Smart Chain" : "Ethereum"} wallet
          </h2>
          <div className="mono break-all text-[12px] text-[var(--text-muted)]">{target.address}</div>
          <div className="mt-2 flex gap-2">
            <CopyButton value={target.address} />
            <ExplorerLink href={explorer(target.network, target.address)}>Explorer <Icon name="external" size={11} /></ExplorerLink>
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={refresh} disabled={busy}>{busy ? <Spinner size={12} /> : <Icon name="refresh" size={12} />} Re-verify</Button>
          {onClose ? (
            <>
              <Link className="btn btn-sm" href={`/wallets/${target.network}/${target.address}`}>Full page</Link>
              <Button size="sm" onClick={onClose} autoFocus aria-label="Close wallet details"><Icon name="x" size={14} /></Button>
            </>
          ) : (
            <Link className="btn btn-sm" href="/">Back to scanner</Link>
          )}
        </div>
      </header>
      <div className="space-y-4 p-5">
        {failure && <div role="alert" className="text-[13px] text-red-300">{failure}</div>}
        {loading && <div className="skeleton h-48 w-full" />}
        {error && !data && <EmptyState title="Wallet data unavailable" description={error} />}
        {b && data && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="label">{b.pricingModel >= 4 ? `Verified total value ${b.complete ? "" : "(minimum)"}` : "Historical snapshot — not verified"}</div>
                <div className="text-[30px] font-semibold text-emerald-400">{b.pricingModel >= 4 ? formatUsd(b.totalUsd) : "—"}</div>
                {b.pricingModel < 4 && <div className="text-[12px] text-amber-300">Legacy estimate: {formatUsd(b.historicalUsd)} — not verified by current rules. Re-verify to refresh.</div>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone={b.complete && !b.unpricedCount ? "emerald" : "amber"}>
                  {!b.complete ? "Partial pricing" : b.unpricedCount ? `Verified minimum · ${b.unpricedCount} unpriced` : "All assets priced"}
                </Badge>
                {b.explorerPriced > 0 && <Badge tone="amber">{b.explorerPriced} undated prices excluded</Badge>}
                <Badge>Balances: {b.provider}</Badge>
                <Badge tone={b.pricingModel >= 4 ? "emerald" : "amber"}>{b.pricingModel >= 4 ? "Pricing model v4" : "Legacy pricing"}</Badge>
                <Badge>Checked {timeAgo(b.fetchedAt)}</Badge>
              </div>
            </div>
            {!b.complete && (
              <ul className="rounded-lg border border-amber-900 bg-amber-950/30 px-4 py-2 text-[12px] text-amber-200">
                {(b.incompleteReasons ?? []).map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
            <StatGrid>
              <Stat label={`Native ${b.nativeSymbol}`} value={formatQuantity(b.nativeQuantity, 5)} hint={b.pricingModel >= 4 ? formatUsd(b.nativeUsd) : "Legacy balance — re-verify"} />
              <Stat label="Verified assets" value={b.pricingModel >= 4 ? b.pricedCount : "—"} />
              <Stat
                label="Unpriced"
                value={b.unpricedCount}
                tone="amber"
                hint={b.unpricedCount ? `indicative only: ${formatUsd(b.unverifiedUsd)}` : undefined}
              />
              <Stat label="Excluded (all)" value={b.excludedCount} />
            </StatGrid>
            {chart.length > 0 && b && (
              <div className="flex flex-wrap items-center gap-6">
                <DonutChart data={chart} centerValue={formatUsd(b.totalUsd, { compact: true })} centerLabel="Verified" />
                <div className="min-w-[180px] flex-1"><ChartLegend data={chart} total={b.totalUsd ?? 0} /></div>
              </div>
            )}
            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} />
              Show excluded and unpriced holdings
            </label>
            {!assets.length ? <EmptyState title="No verified holdings" /> : (
              <table className="table cards">
                <thead><tr><th>Token</th><th className="num">Amount</th><th className="num">Unit price</th><th className="num">Verified value</th><th>Price source</th></tr></thead>
                <tbody>
                  {assets.map((a) => (
                    <tr key={a.id}>
                      <td data-label="Token"><span><b>{a.symbol.slice(0, 20)}</b> <span className="text-[11px] text-[var(--text-dim)]">{a.name?.slice(0, 40)}</span></span></td>
                      <td data-label="Amount" className="num mono">{formatQuantity(a.quantity, 4)}</td>
                      <td data-label="Unit price" className="num mono">{a.usdPrice === null ? "—" : formatUsd(a.usdPrice)}</td>
                      <td data-label="Verified value" className="num mono text-emerald-400">{a.excluded || a.usdValue === null ? "—" : formatUsd(a.usdValue)}</td>
                      <td data-label="Price source" className="text-[12px]">
                        {a.excluded ? (
                          <span className="text-amber-400">{a.exclusionReason}</span>
                        ) : a.priceConfidence === "explorer" ? (
                          <span title="The balance provider returned a live market price but no timestamp for it.">
                            {a.priceProvider} feed · no timestamp
                          </span>
                        ) : (
                          `${a.priceProvider}${a.priceConfidence === "cross-checked" ? " · cross-checked" : ""} · ${timeAgo(a.priceFetchedAt)}`
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
        {!b && !loading && <Button variant="primary" onClick={refresh} disabled={busy}>Verify now</Button>}
      </div>
    </div>
  );
}
