import { notFound } from "next/navigation";
import WalletView from "@/components/WalletView";
import { isEvmAddress } from "@/lib/config";

export default async function Page({ params }: { params: Promise<{ network: string; address: string }> }) {
  const { network, address } = await params;
  if ((network !== "ethereum" && network !== "bsc") || !isEvmAddress(address)) notFound();
  return <WalletView network={network} address={address} />;
}
