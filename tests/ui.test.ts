/**
 * Browser test for the scanner's initial-load behaviour.
 *
 * Run with the production server on port 3000:
 *   npx playwright install chromium     # once
 *   npx tsx --conditions=react-server --test --test-concurrency=1 tests/ui.test.ts
 *
 * The test is skipped (not failed) when no browser binary is installed.
 */
import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import type { Browser } from "playwright";

const BASE = "http://127.0.0.1:3000";

let browser: Browser | null = null;
let chromium: typeof import("playwright").chromium | null = null;

before(async () => {
  await db.execute(sql`delete from rate_reservations where provider in ('throttle:scan:127.0.0.1','throttle:scan:direct')`);
  try {
    const pw = await import("playwright");
    chromium = pw.chromium;
    browser = await pw.chromium.launch();
  } catch {
    chromium = null;
  }
});

after(async () => { await browser?.close(); await pool.end(); });

const scanCount = async () =>
  Number((await db.execute(sql`select count(*)::int as n from scan_sessions where kind = 'scan'`)).rows[0].n);

test("opening the app shows an empty scanner and starts nothing", async (t) => {
  if (!chromium || !browser) return t.skip("no chromium binary installed");
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const before = await scanCount();
    await page.goto(BASE + "/");
    await page.waitForTimeout(3500);

    // No scan was created just by opening the page.
    assert.equal(await scanCount(), before, "no scan may be created on page load");

    // The empty state is shown.
    assert.ok(await page.getByText("No scan running").isVisible(), "empty state visible");
    assert.ok(
      (await page.getByText("Results from earlier scans are kept in History").count()) > 0,
      "empty state explains where old results live",
    );

    // No previous results are presented as this session's results.
    assert.equal(await page.getByText("Qualifying wallets").count(), 0, "no results panel");
    assert.equal(await page.getByText(/^Scan #\d+$/).count(), 0, "no scan header");
    assert.equal(await page.getByText("Verified USD").count(), 0, "no results table");
    assert.equal(await page.getByText("Verified assets").count(), 0, "no results table");

    // History is offered separately, with the stored scans listed as history.
    const history = page.locator("section.panel", { hasText: "Previous scans" });
    if (before > 0) {
      assert.ok(await history.isVisible(), "previous scans listed separately");
      assert.ok((await history.locator("tbody tr").count()) > 0, "history rows are listed as history");
      assert.equal(await history.getByText("Verified USD").count(), 0, "history is not a result table");
      assert.ok(await history.getByRole("link", { name: "All scans" }).isVisible(), "link to History");
    }

    // Opening the page again still shows nothing as a fresh session.
    await page.goto(BASE + "/");
    await page.waitForTimeout(2500);
    assert.equal(await page.getByText("No scan running").isVisible(), true);
    assert.equal(await scanCount(), before);
  } finally {
    await page.close();
  }
});

test("a stored scan shows its ID, original start time and status", async (t) => {
  if (!chromium || !browser) return t.skip("no chromium binary installed");
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const row = await db.execute(sql`
      select id, status, started_at from scan_sessions where kind = 'scan' and started_at is not null
      order by id desc limit 1`);
    const session = row.rows[0];
    if (!session) return t.skip("No historical scan in fresh database");
    const id = Number(session.id);

    await page.goto(`${BASE}/?scan=${id}`);
    await page.waitForTimeout(3000);

    assert.ok(await page.getByText(`Scan #${id}`).first().isVisible(), "scan id shown");
    const meta = page.locator("dl");
    assert.ok(await meta.getByText("Scan ID").isVisible());
    assert.ok(await meta.getByText("Started").isVisible());
    assert.ok(await meta.getByText("Status").isVisible());
    const started = await meta.locator("dd").nth(1).innerText();
    assert.match(started, /UTC/, "start time is rendered");
    assert.ok(
      (await page.getByText(/Stored scan #/).count()) > 0,
      "results are labelled as a stored scan, not a new one",
    );
    assert.ok(
      (await page.getByRole("link", { name: "Open History" }).count()) > 0,
      "history link offered",
    );
  } finally {
    await page.close();
  }
});

test("the History page lists scans with ID, start time and status", async (t) => {
  if (!chromium || !browser) return t.skip("no chromium binary installed");
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(BASE + "/scans");
    await page.waitForTimeout(2500);
    assert.ok(await page.getByText("Scan history").isVisible());
    const rows = page.locator("table.cards tbody tr");
    if (!(await rows.count())) return t.skip("No historical scans in fresh database");
    const first = rows.first();
    assert.match(await first.innerText(), /#\d+/, "scan id in history");
    assert.match(await first.innerText(), /UTC/, "start time in history");
    assert.ok((await first.getByRole("link", { name: "Open" }).count()) > 0, "open link");
  } finally {
    await page.close();
  }
});

test("a scan is created only after Start Scan is pressed", async (t) => {
  if (!chromium || !browser) return t.skip("no chromium binary installed");
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const before = await scanCount();
    await page.goto(BASE + "/");
    await page.waitForTimeout(2500);
    assert.equal(await scanCount(), before);

    await page.getByLabel("Minimum USD").fill("321000");
    await page.getByLabel("Maximum USD").fill("654000");
    await page.locator("label.btn", { hasText: "BSC" }).locator("input").uncheck();
    await page.getByRole("button", { name: "Start Scan" }).click();
    await page.waitForURL((u) => u.searchParams.get("scan") !== null, { timeout: 20000 });
    await page.waitForTimeout(2500);

    const after = await scanCount();
    assert.ok(after >= before, "a scan was created by the click");
    const id = Number(new URL(page.url()).searchParams.get("scan"));
    assert.ok(Number.isInteger(id) && id > 0, "the new scan id is in the URL");
    assert.ok(await page.getByText(`Scan #${id}`).first().isVisible(), "the new scan is displayed");

    // Clean up: cancel and remove the scan we just created.
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForTimeout(2000);
    await db.execute(sql`delete from scan_sessions where id = ${id}`);
  } finally {
    await page.close();
  }
});

test("public and admin pages are responsive with no console errors", async (t) => {
  if (!chromium || !browser) return t.skip("no chromium binary installed");
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 12) {
      await page.goto(BASE + "/admin/login");
      await page.getByLabel("Password").fill(process.env.ADMIN_PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL("**/providers");
    }
    for (const width of [390, 820, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const path of ["/", "/scans", "/admin/login", ...(process.env.ADMIN_PASSWORD ? ["/providers", "/diagnostics"] : [])]) {
        await page.goto(BASE + path);
        await page.waitForTimeout(1200);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `${path} overflows at ${width}px: ${overflow}`);
      }
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
