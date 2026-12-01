/**
 * pnpm check:phone -- /demo/admin/requests /demo/admin/payments ...
 *
 * The two phone gates of plan-operate-first-ux §3.4 at 375x812 with animations off:
 * no element's right edge passes the viewport (not counting elements inside their
 * own horizontal scroller, or the toaster), and the first record row's top is
 * above 700 px. The measuring itself is scripts/phone-gate-probe.js.
 *
 * Needs a running dev server (BASE_URL, default http://localhost:3000) and signs in
 * with POST /api/demo/login. Playwright is not a dependency of this repo, so:
 *   - if `playwright` resolves (installed ad hoc), this drives it and exits 1 on a fail;
 *   - otherwise it prints what to do in the Browser pane: navigate to each URL at
 *     375x812 after POSTing /api/demo/login, evaluate the probe, read `pass`.
 * The Playwright branch has not been run here (Session 8 measured in the pane).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = process.env.BASE_URL || "http://localhost:3000";
const paths = process.argv.slice(2).filter((a) => a.startsWith("/"));
if (!paths.length) {
  console.error("usage: pnpm check:phone -- /demo/admin/requests [/demo/admin/payments ...]");
  process.exit(2);
}
const probe = readFileSync(fileURLToPath(new URL("./phone-gate-probe.js", import.meta.url)), "utf8");

let chromium: any;
try {
  const pw: any = await import(/* @vite-ignore */ "playwright");
  chromium = pw.chromium;
} catch {
  console.log("Playwright is not installed. In the Browser pane (375x812):");
  console.log(`  1. fetch("${base}/api/demo/login", { method: "POST" })`);
  for (const p of paths) console.log(`  2. navigate to ${base}${p}, wait ~3 s, evaluate ${fileURLToPath(new URL("./phone-gate-probe.js", import.meta.url))}`);
  console.log("  3. the result's `pass` is both gates; `overflow` and `firstRowTop` say why not.");
  process.exit(0);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
const login = await ctx.request.post(`${base}/api/demo/login`);
if (!login.ok()) {
  console.error(`demo login failed: ${login.status()}`);
  process.exit(2);
}
let failed = 0;
for (const p of paths) {
  const page = await ctx.newPage();
  await page.goto(`${base}${p}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const r: any = await page.evaluate(probe);
  const ok = r.pass;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${p}  firstRowTop=${r.firstRowTop}  overflow=${r.overflowCount}`);
  if (!ok && r.overflow?.length) console.log("  ", JSON.stringify(r.overflow.slice(0, 3)));
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
