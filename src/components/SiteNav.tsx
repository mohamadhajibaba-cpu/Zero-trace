"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { api, useData } from "@/lib/client";
import { Badge, Icon, StatusDot } from "./terminal";

const PUBLIC = [
  { href: "/", label: "Scanner", icon: "scan" as const },
  { href: "/scans", label: "History", icon: "history" as const },
];
const ADMIN = [
  { href: "/providers", label: "Providers", icon: "shield" as const },
  { href: "/diagnostics", label: "Diagnostics", icon: "activity" as const },
];

export default function SiteNav() {
  const pathname = usePathname();
  const { data, error } = useData<{ ok: boolean; discoveryReady: boolean }>("/api/health", 30_000);
  // Re-read the session whenever the route changes (after sign-in / sign-out).
  const session = useData<{ admin: boolean }>(`/api/admin/session?at=${encodeURIComponent(pathname)}`, 60_000);
  const [leaving, setLeaving] = useState(false);
  const signOut = async () => {
    setLeaving(true);
    await api("/api/admin/session", { method: "DELETE" }).catch(() => {});
    // A full reload drops all client state after sign-out.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/";
  };
  const link = (item: { href: string; label: string; icon: "scan" | "history" | "shield" | "activity" }) => {
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    return (
      <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`nav-link ${active ? "active" : ""}`}>
        <Icon name={item.icon} size={14} />
        {item.label}
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-50 border-b border-[var(--border)] bg-[rgba(7,11,20,0.95)]">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2.5 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-700 bg-[rgba(16,185,129,0.12)] text-emerald-400">
            <Icon name="scan" size={17} />
          </span>
          <span className="text-[13px] font-semibold tracking-[0.14em]">
            RICH WALLET <span className="text-emerald-400">SCANNER</span>
          </span>
        </Link>
        <nav aria-label="Main" className="order-3 flex w-full flex-wrap items-center gap-1 md:order-none md:w-auto md:flex-1">
          {PUBLIC.map(link)}
          <span className="mx-2 hidden h-4 w-px bg-[var(--border-strong)] sm:block" />
          {session.data?.admin ? (
            <>
              <span className="hidden text-[10px] uppercase tracking-[0.14em] text-[var(--text-dim)] sm:inline">Admin</span>
              {ADMIN.map(link)}
              <button type="button" className="nav-link" onClick={signOut} disabled={leaving}>Sign out</button>
            </>
          ) : (
            link({ href: "/admin/login", label: "Admin sign in", icon: "shield" })
          )}
        </nav>
        <div className="ml-auto">
          {data ? (
            <Badge tone={data.discoveryReady ? "emerald" : "amber"}>
              <StatusDot tone={data.discoveryReady ? "emerald" : "amber"} />
              {data.discoveryReady ? "Discovery key set" : "No Ethplorer key"}
            </Badge>
          ) : (
            <Badge tone={error ? "red" : "muted"}>{error ? "Server unreachable" : "Checking…"}</Badge>
          )}
        </div>
      </div>
    </header>
  );
}
