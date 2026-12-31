import "dotenv/config";
import { setTimeout as sleep } from "node:timers/promises";
import { tick } from "../src/lib/engine/worker";

async function main() {
  console.log("Rich Wallet Scanner durable worker started");
  for (;;) {
    await tick(Date.now() + 45000).catch(e => console.error(e instanceof Error ? e.message : e));
    await sleep(4000);
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
