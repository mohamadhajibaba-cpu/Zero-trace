import { ProviderError } from "@/lib/providers/http";
import { redact } from "@/lib/redact";

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store, must-revalidate",
      ...(headers ?? {}),
    },
  });
}

export function apiError(
  message: string,
  status = 400,
  code = "BAD_REQUEST",
): Response {
  return json({ error: { message, code } }, status);
}

export function errorFromUnknown(error: unknown): Response {
  if (error instanceof ProviderError) {
    const status =
      error.code === "NOT_CONFIGURED" || error.code === "DISCOVERY_UNSUPPORTED"
        ? 400
        : error.code === "BUDGET_EXCEEDED" || error.code === "QUOTA_EXCEEDED"
          ? 429
          : 502;
    return apiError(redact(error.message).slice(0, 300), status, error.code);
  }
  // Internal errors (e.g. database query text) stay in the server log.
  console.error("[api]", error instanceof Error ? redact(error.message).slice(0, 500) : "unknown error");
  return apiError("Internal server error. The administrator can check the server log.", 500, "INTERNAL_ERROR");
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function pagination(request: Request, defaultPageSize = 20) {
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number(url.searchParams.get("pageSize")) || defaultPageSize),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function logApiError(context: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(`[api:${context}]`, error.message);
  } else {
    console.error(`[api:${context}]`, error);
  }
}
