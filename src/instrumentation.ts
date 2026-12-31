/** Long-running Node hosts can run the embedded worker; serverless hosts use the secure scheduler. */
export async function register() {
  const embedded = process.env.WORKER_MODE === "embedded" || (!process.env.WORKER_MODE && !process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (process.env.NEXT_RUNTIME === "nodejs" && embedded && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startWorker } = await import("@/lib/engine/worker");
    startWorker();
  }
}
