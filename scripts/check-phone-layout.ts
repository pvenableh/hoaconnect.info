/**
 * pnpm check:phone [-- --base http://localhost:3000] [--role admin|owner|tenant|board|team|manager] [--deep] [--width 768] [--dark] [/demo/admin/requests ...]
 *
 * The two phone gates of plan-operate-first-ux §3.4 at 375x812 with animations and
 * transitions off: no element's right edge passes the viewport (not counting elements
 * inside their own horizontal scroller, the toaster, the app pill), and the first record
 * row's top is above 700 px. The measuring is scripts/phone-gate-probe.js, the single
 * source; this file signs in, loads each route and prints one line per route.
 *
 * `--deep` also follows, from each page, the first record row's link (`[data-record-row]`),
 * once; the page it reaches is held to the same gates.
 *
 * Needs a running dev server (default http://localhost:3000, or --base / BASE_URL) and
 * Playwright's Chromium (`npx playwright install chromium`). Signs in with
 * POST /api/demo/login ({ role }, dev only). With no routes it runs DEFAULT_ROUTES for the admin, and for any other --role the routes of that role's own app pill and More sheet. Exits 1 on any failure.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { navEntry } from "../core/shared/nav/registry";
import { deepRoutes, demoPath, exitCode, formatLine, normalizeRoute, parseArgs, type ProbeResult } from "./phone-gate-lib";

const { base, routes: given, role, discover, deep, width, dark } = parseArgs(process.argv.slice(2), process.env);
const probe = readFileSync(fileURLToPath(new URL("./phone-gate-probe.js", import.meta.url)), "utf8");
const NO_MOTION = "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}";

// The full Chromium (new headless), not the headless shell: the shell crashed the renderer on every app page.
const browser = await chromium.launch({ channel: "chromium" });
// Routes are found on the phone's tab bar (375); `--width` and `--dark` set where they are measured.
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
// Signing in as a persona needs the dev server (the endpoint ignores `role` in production).
const login = await ctx.request.post(`${base}/api/demo/login`, { data: { role } });
if (!login.ok()) {
  console.error(`demo login failed: ${login.status()} (is the dev server up at ${base}?)`);
  await browser.close();
  process.exit(2);
}

// A role's routes: what its app pill and More sheet actually list.
let routes = given;
if (discover) {
  const page = await ctx.newPage();
  await page.goto(`${base}/demo`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForSelector("[data-app-rail]", { timeout: 30000 }).catch(() => {});
  const tabs = await page.$$eval("[data-rail-app]", (els) => els.map((e) => e.getAttribute("href") ?? ""));
  // dispatchEvent, not click: the dev overlay's badge sits over the pill's end.
  await page.locator("[data-rail-more]").dispatchEvent("click", {}, { timeout: 5000 }).catch(() => {});
  await page.waitForSelector("[data-page-list-sheet] [data-floor]", { timeout: 10000 }).catch(() => {});
  const keys = await page.$$eval("[data-page-list-sheet] [data-floor]", (els) =>
    els.map((e) => (e as HTMLElement).dataset.floor ?? ""),
  );
  await page.close();
  routes = [...new Set([...tabs.filter(Boolean), ...keys.flatMap((k) => (navEntry(k)?.path ? [demoPath(navEntry(k)!.path)] : []))])];
  console.log(`${role}: tabs = ${tabs.join(", ")}; more = ${keys.join(", ")}`);
}

const measure =
  width === 375 && !dark
    ? ctx
    : await browser.newContext({
        viewport: { width, height: width < 768 ? 812 : 1024 },
        reducedMotion: "reduce",
        colorScheme: dark ? "dark" : "light",
        storageState: await ctx.storageState(),
      });
if (measure !== ctx) console.log(`measured at ${width}px${dark ? ", dark" : ""}`);

const results: ProbeResult[] = [];
// The queue: the shell's routes first; --deep appends what each page leads to. `seen` dedupes.
const queue: { path: string; kind: "base" | "pill" | "record" }[] = routes.map((path) => ({ path, kind: "base" as const }));
const seen = new Set(routes.map((r) => normalizeRoute(r, base) ?? r));
for (let qi = 0; qi < queue.length; qi++) {
  const { path, kind } = queue[qi]!;
  const page = await measure.newPage();
  // What the page said while it loaded: console errors, hydration warnings,
  // uncaught errors, 5xx and 404 responses. Any of them fails the route.
  const problems: string[] = [];
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" || /hydration/i.test(t)) problems.push(`console ${m.type()}: ${t.slice(0, 160)}`);
  });
  page.on("pageerror", (e) => problems.push(`uncaught: ${e.message.slice(0, 160)}`));
  page.on("response", (r) => {
    if (r.status() >= 500 || r.status() === 404) problems.push(`${r.status()} ${r.url().replace(base, "").slice(0, 120)}`);
  });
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
    if (problems.length) r.pass = false;
    results.push(r);
    console.log(formatLine(kind === "base" ? path : `${path}  (${kind})`, r));
    for (const p of [...new Set(problems)].slice(0, 5)) console.log(`    ! ${p}`);
    if (!r.pass && r.overflow?.length) console.log("   ", JSON.stringify(r.overflow.slice(0, 3)));
    if (deep && kind !== "record") {
      const found = await page.evaluate(() => {
        // The first record row that links somewhere: a marked row, a record tile, a grouped row, a table row or a list item.
        const rows = document.querySelectorAll(
          "main [data-record-row], main [data-slot=record-tile], main .record-tile, main .grouped-row, main tbody tr, main ul > li",
        );
        let link: HTMLAnchorElement | null = null;
        for (const row of rows) {
          const a = row.matches("a[href]") ? (row as HTMLAnchorElement) : row.querySelector<HTMLAnchorElement>("a[href]");
          const href = a?.getAttribute("href") ?? "";
          if (a && href.startsWith("/") && !href.startsWith("//") && a.pathname + a.search !== location.pathname + location.search) {
            link = a;
            break;
          }
        }
        return { pills: [] as string[], record: link ? link.href : null };
      });
      for (const next of deepRoutes(found, base, seen, false)) {
        seen.add(next.path);
        queue.push(next);
      }
    }
  } catch (e) {
    results.push({ pass: false, overflowCount: 0, firstRowTop: null });
    console.log(`FAIL ${path}  ${(e as Error).message.split("\n")[0]}`);
  }
  await page.close();
}
await browser.close();
process.exit(exitCode(results));
