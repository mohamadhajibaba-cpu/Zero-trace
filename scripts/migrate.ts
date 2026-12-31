import "dotenv/config";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db, pool } from "../src/db";

async function main() {
  await db.execute(sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const existing = await db.execute(sql`select to_regclass('public.scan_sessions') as name`);
  const dir = join(process.cwd(), "migrations");
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort()) {
    if (name.startsWith("0000_") && existing.rows[0]?.name) continue; // existing install: release SQL is additive
    const done = await db.execute(sql`select 1 from schema_migrations where name=${name}`);
    if (done.rows.length) continue;
    await db.transaction(async tx => {
      await tx.execute(sql.raw(readFileSync(join(dir, name), "utf8")));
      await tx.execute(sql`insert into schema_migrations(name) values (${name})`);
    });
    console.log(`Applied ${name}`);
  }
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => pool.end());
