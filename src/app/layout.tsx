import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import SiteNav from "@/components/SiteNav";

export const metadata: Metadata = {
  title: "Rich Wallet Scanner — Multi-Chain Wallet Discovery",
  description:
    "Discover previously unknown cryptocurrency wallets within a USD value range using real token-holder data, complete balance verification and decimal-safe valuation.",
  keywords: [
    "crypto wallet discovery",
    "token holders",
    "Ethplorer",
    "Alchemy",
    "blockchain analytics",
    "wallet scanner",
  ],
};

export const viewport: Viewport = {
  themeColor: "#080a0d",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        className="min-h-screen bg-[var(--bg)] text-[var(--text)] antialiased"
        style={{
          backgroundImage:
            "radial-gradient(1200px 500px at 50% -200px, rgba(16,185,129,0.07), transparent 70%)",
          backgroundRepeat: "no-repeat",
        }}
      >
        <SiteNav />
        <main className="min-h-[calc(100vh-60px)]">{children}</main>
        <footer className="border-t border-[var(--border)] px-4 py-5 sm:px-6">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-dim)]">
            <span>
              Rich Wallet Scanner · read-only blockchain research terminal · no private keys, signing,
              withdrawals or transfers.
            </span>
            <span>
              Data: <a className="underline" href="https://ethplorer.io" target="_blank" rel="noreferrer">Ethplorer</a> · <a className="underline" href="https://routescan.io" target="_blank" rel="noreferrer">Routescan</a> · <a className="underline" href="https://www.diadata.org" target="_blank" rel="noreferrer">DIA</a> · <a className="underline" href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a>. Holder-index coverage only.
            </span>
            <a href="/downloads/rich-wallet-scanner.zip" className="underline hover:text-emerald-400">Download source ZIP</a>
          </div>
        </footer>
      </body>
    </html>
  );
}
