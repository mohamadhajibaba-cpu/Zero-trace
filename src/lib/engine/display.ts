/**
 * Presentation rules for scan state.
 *
 * A "running" row whose lease has expired means the worker died — the host
 * slept, restarted or was recycled. Reporting it as running would contradict
 * the fact that nothing is advancing, so it is shown as interrupted (and the
 * worker reclaims it as soon as it next runs).
 */
export function displayStatus(session: { status?: unknown; leaseExpiresAt?: unknown }): string {
  const status = String(session.status ?? "");
  if (status !== "running") return status;
  const lease = session.leaseExpiresAt;
  if (!lease) return "interrupted";
  return new Date(lease as string | Date).getTime() < Date.now() ? "interrupted" : "running";
}

/** True when a human can still push this scan forward. */
export function isResumable(status: string, remaining: number): boolean {
  return ["paused", "interrupted", "cancelled", "failed"].includes(status) || (status === "completed" && remaining > 0);
}
