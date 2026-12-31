"use client";

import { WalletBody } from "./WalletDetail";

export default function WalletView({ network, address }: { network: string; address: string }) {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-6">
      <div className="panel overflow-hidden">
        <WalletBody target={{ network, address }} />
      </div>
    </div>
  );
}
