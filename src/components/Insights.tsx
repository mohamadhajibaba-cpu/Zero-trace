"use client";

import { useState } from "react";
import { formatUsd } from "@/lib/client";

type Point = { address: string; totalUsd: number | null };

export default function Insights({ rows, min, max, status }: { rows: Point[]; min: number; max: number; status: string }) {
  const [picked, setPicked] = useState("");
  const values = rows.map((r) => r.totalUsd!).sort((a, b) => a - b);
  const total = values.reduce((a, b) => a + b, 0);
  const mid = values.length >> 1;
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  const selected = rows.find((r) => r.address === picked);
  const step = status === "completed" ? 3 : status === "running" || status === "paused" || status === "interrupted" ? 2 : status === "queued" ? 1 : 0;
  return (
    <section className="ins">
      <div className="steps">
        {["Queued", "Scanning", "Complete"].map((label, i) => (
          <span key={label} className={step > i ? "on" : ""}>{label}</span>
        ))}
      </div>
      <h2>Wealth map</h2>
      <div className="map">
        {rows.map((r, i) => (
          <button key={r.address} aria-label={`${r.address} ${formatUsd(r.totalUsd!)}`} aria-pressed={picked === r.address} onClick={() => setPicked(r.address)}
            style={{ left: `${4 + (92 * (r.totalUsd! - min)) / Math.max(max - min, 1)}%`, top: `${18 + ((i * 37) % 64)}%`, width: 12 + (18 * r.totalUsd!) / Math.max(...values), aspectRatio: "1" }} />
        ))}
      </div>
      <div className="axis"><span>{formatUsd(min)}</span><span>{formatUsd(max)}</span></div>
      <p>
        {selected ? `${selected.address.slice(0, 8)}…${selected.address.slice(-6)} holds ${formatUsd(selected.totalUsd!)}.`
          : values.length ? `Median wallet ${formatUsd(median)}. The largest holds ${Math.round((100 * values[values.length - 1]) / total)}% of the combined value. Tap a dot to inspect it.`
          : "Verified wallets will appear on the map."}
      </p>
    </section>
  );
}
