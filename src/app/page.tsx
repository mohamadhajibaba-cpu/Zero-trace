import { Suspense } from "react";
import ProHome from "@/components/ProHome";
import ScannerPage from "@/components/ScannerPage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ scan?: string }> }) {
  // History links (/?scan=ID) still open the detailed view.
  if (!(await searchParams).scan) return <ProHome />;
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1600px] px-6 py-16 text-center text-[13px] text-[var(--text-muted)]">
          Loading discovery terminal…
        </div>
      }
    >
      <ScannerPage />
    </Suspense>
  );
}
