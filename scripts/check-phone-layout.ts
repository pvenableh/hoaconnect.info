/**
 * pnpm check:phone [-- --base http://localhost:3000] [/demo/admin/requests ...]
 *
 * The two phone gates of plan-operate-first-ux §3.4 at 375x812 with animations and
 * transitions off: no element's right edge passes the viewport (not counting elements
 * inside their own horizontal scroller, the toaster, the dock), and the first record
 * row's top is above 700 px. The measuring is scripts/phone-gate-probe.js, the single
 * source; this file signs in, loads each route and prints one line per route.
 *
 * Needs a running dev server (default http://localhost:3000, or --base / BASE_URL) and
 * Playwright's Chromium (`npx playwright install chromium`). Signs in with
 * POST /api/demo/login. With no routes it runs DEFAULT_ROUTES. Exits 1 on any failure.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { exitCode, formatLine, parseArgs, type ProbeResult } from "./phone-gate-lib";

const { base, routes } = parseArgs(process.argv.slice(2), process.env);
const probe = readFileSync(fileURLToPath(new URL("./phone-gate-probe.js", import.meta.url)), "utf8");
const NO_MOTION = "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}";

// The full Chromium (new headless), not the headless shell: the shell crashed the renderer on every app page.
const browser = await chromium.launch({ channel: "chromium" });
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
const login = await ctx.request.post(`${base}/api/demo/login`);
if (!login.ok()) {
  console.error(`demo login failed: ${login.status()} (is the dev server up at ${base}?)`);
  await browser.close();
  process.exit(2);
}

const results: ProbeResult[] = [];
for (const path of routes) {
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.addStyleTag({ content: NO_MOTION });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    // A page's own loading spinner is not its content: wait for it to go (up to 10 s).
    await page
      .waitForFunction(() => !document.querySelector("main .spinner-ios"), undefined, { timeout: 10000 })
      .catch(() => {});
    const r = (await page.evaluate(probe)) as ProbeResult;
    results.push(r);
    console.log(formatLine(path, r));
    if (!r.pass && r.overflow?.length) console.log("   ", JSON.stringify(r.overflow.slice(0, 3)));
  } catch (e) {
    results.push({ pass: false, overflowCount: 0, firstRowTop: null });
    console.log(`FAIL ${path}  ${(e as Error).message.split("\n")[0]}`);
  }
  await page.close();
}
await browser.close();
process.exit(exitCode(results));
