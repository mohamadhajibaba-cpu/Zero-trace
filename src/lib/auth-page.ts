import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, sessionIsValid } from "@/lib/auth";

/** Server-side gate for admin pages: nothing is rendered for anonymous visitors. */
export async function requireAdminPage(path: string): Promise<void> {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!(await sessionIsValid(token))) redirect(`/admin/login?next=${encodeURIComponent(path)}`);
}
