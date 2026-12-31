import ProvidersPage from "@/components/ProvidersPage";
import { requireAdminPage } from "@/lib/auth-page";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Page() {
  await requireAdminPage("/providers");
  return <ProvidersPage />;
}
