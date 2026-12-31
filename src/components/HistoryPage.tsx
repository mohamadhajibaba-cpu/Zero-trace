"use client";

import Link from "next/link";
import { useState } from "react";
import { api, formatDateTime, formatNumber, formatUsd, resumable, scanAction, scanToken, useAdmin, useData, STATUS_TONE, type ScanSession } from "@/lib/client";
import { Badge, Button, EmptyState, Icon, Pagination, Panel } from "./terminal";

const time = (value: string | null) => formatDateTime(value);

export default function HistoryPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [network, setNetwork] = useState("");
  const { admin } = useAdmin();
  const { data, error, loading, reload } = useData<{ sessions: ScanSession[]; pagination: { total: number; totalPages: number } }>(
    `/api/scans?page=${page}&pageSize=15${status ? `&status=${status}` : ""}`, 6000);

  const act = async (id: number, action: "resume" | "cancel" | "delete") => {
    if (action === "delete" && !window.confirm(`Delete scan #${id} and its results?`)) return;
    try {
      await (action === "delete" ? api(`/api/scans/${id}`, { method: "DELETE" }) : scanAction(id, action));
      setMessage(`Scan #${id}: ${action} requested.`);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Action failed");
    }
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[26px] font-semibold tracking-tight">Scan history</h1>
        <div className="flex flex-wrap gap-2">
        <select aria-label="Filter by network" className="select w-40" value={network} onChange={(e) => setNetwork(e.target.value)}>
          <option value="">All networks</option><option value="ethereum">Ethereum</option><option value="bsc">BNB Chain</option>
        </select>
        <select aria-label="Filter by status" className="select w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {Object.keys(STATUS_TONE).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        </div>
      </header>
      {(message || error) && <div role="status" className="panel px-4 py-3 text-[13px]">{message ?? error}</div>}
      <Panel>
        {loading ? <div className="skeleton h-48 w-full" /> : !data?.sessions.length ? (
          <EmptyState icon={<Icon name="history" size={28} />} title="No scans found" />
        ) : (
          <table className="table cards">
            <thead>
              <tr><th>Scan</th><th>Status</th><th>Networks</th><th>Range</th><th>Started</th><th>Completed</th>
                <th className="num">Candidates</th><th className="num">Analyzed</th><th className="num">Qualifying</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {data.sessions.filter((s) => !network || s.config.networks.includes(network)).map((s) => (
                <tr key={s.id}>
                  <td data-label="Scan" className="mono">#{s.id}</td>
                  <td data-label="Status"><span title={s.pauseReason ?? s.error ?? ""}><Badge tone={STATUS_TONE[s.status]}>{s.status.toUpperCase()}</Badge></span></td>
                  <td data-label="Networks">{s.config.networks.join(", ")}</td>
                  <td data-label="Range" className="mono text-[12px]">{formatUsd(s.config.minValue)} – {formatUsd(s.config.maxValue)}</td>
                  <td data-label="Started">{time(s.startedAt)}</td>
                  <td data-label="Completed">{s.status === "completed" ? time(s.finishedAt) : "—"}</td>
                  <td data-label="Candidates" className="num">{formatNumber(s.stats?.unique ?? 0)}</td>
                  <td data-label="Analyzed" className="num">{formatNumber(s.stats?.analyzed ?? 0)}</td>
                  <td data-label="Qualifying" className="num">{formatNumber(s.stats?.qualifying ?? 0)}{(s.stats?.historicalQualifying ?? 0) > 0 && <span className="text-[10px] text-amber-400"> · {s.stats!.historicalQualifying} legacy</span>}{(s.stats?.remaining ?? 0) > 0 && <span className="text-[11px] text-amber-400"> ({s.stats!.remaining} left)</span>}</td>
                  <td data-label="Actions">
                    <span className="inline-flex flex-wrap justify-end gap-1.5">
                      <Link className="btn btn-sm" href={`/?scan=${s.id}`}>Open</Link>
                      {(admin || scanToken(s.id)) && resumable(s) && <Button size="sm" variant="primary" onClick={() => act(s.id, "resume")}>{s.status === "completed" ? "Re-verify" : "Resume"}</Button>}
                      {["queued", "running", "paused"].includes(s.status)
                        ? (admin || scanToken(s.id)) && <Button size="sm" variant="danger" onClick={() => act(s.id, "cancel")}>Cancel</Button>
                        : admin && <Button size="sm" variant="danger" aria-label={`Delete scan ${s.id}`} onClick={() => act(s.id, "delete")}><Icon name="trash" size={12} /></Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <Pagination page={page} totalPages={data.pagination.totalPages} total={data.pagination.total} onPage={setPage} />}
      </Panel>
    </div>
  );
}
