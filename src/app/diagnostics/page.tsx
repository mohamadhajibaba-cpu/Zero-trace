import DiagnosticsPage from "@/components/DiagnosticsPage";
import { requireAdminPage } from "@/lib/auth-page";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Page() {
  await requireAdminPage("/diagnostics");
  return <DiagnosticsPage />;
}
