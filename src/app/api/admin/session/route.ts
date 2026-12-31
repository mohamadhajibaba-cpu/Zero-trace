import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, readBody } from "@/lib/api";
import { adminConfigured, isAdmin, login, logout, readCookie, sameOrigin, sessionCookie, throttle } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    return json({ admin: await isAdmin(request), configured: adminConfigured() });
  } catch (error) {
    return errorFromUnknown(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!sameOrigin(request)) return apiError("Cross-origin request rejected.", 403, "FORBIDDEN");
    if (!adminConfigured()) {
      return apiError("Admin access is closed: set ADMIN_PASSWORD (12+ characters) on the server.", 503, "ADMIN_DISABLED");
    }
    if (!(await throttle("login", request, 5, 40, 900))) {
      return apiError("Too many sign-in attempts. Try again in 15 minutes.", 429, "THROTTLED");
    }
    const password = String((await readBody(request)).password ?? "").slice(0, 200);
    const token = await login(password);
    if (!token) return apiError("Wrong password.", 401, "UNAUTHORIZED");
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, token) });
  } catch (error) {
    return errorFromUnknown(error);
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return apiError("Cross-origin request rejected.", 403, "FORBIDDEN");
  await logout(readCookie(request));
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, null) });
}
