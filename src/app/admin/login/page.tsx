import LoginForm from "@/components/LoginForm";
import { adminConfigured } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { title: "Admin sign in — Rich Wallet Scanner", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only fixed internal destinations: no open redirect.
  const target = next === "/diagnostics" ? "/diagnostics" : "/providers";
  return <LoginForm next={target} configured={adminConfigured()} />;
}
