/** What the guides say and where they point (docs/spec-guides.md §7, §8). */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES, PENDING_SCREENS, SCREEN_NAMES } from "../../core/shared/guides/index";
import { HINT_IDS, HINTS } from "../../core/shared/guides/hints";
import type { Guide, GuideAudience, GuideScreen, SetupLetter } from "../../core/shared/guides/types";

const screens = Object.keys(SCREEN_NAMES) as GuideScreen[];
const OPENERS: Partial<Record<GuideScreen, GuideAudience[]>> = {
  "owner-pay": ["owner"],
  "owner-account": ["owner"],
  bookkeeping: ["admin", "bookkeeper"],
  communities: ["admin", "manager"],
};
const openers = (s: GuideScreen) => OPENERS[s] ?? (["admin", "treasurer", "manager"] as GuideAudience[]);

/** Only communities on QuickBooks have these screens. */
const QUICKBOOKS_ONLY: GuideScreen[] = ["quickbooks"];
const COVERED: SetupLetter[] = ["A", "B", "C", "D"];

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith(".vue") ? [readFileSync(path, "utf8")] : [];
  });
const app = sources("app").join("\n");

const route = (path: string) =>
  [`app/pages/[slug]${path}.vue`, `app/pages/[slug]${path}/index.vue`].some((f) => existsSync(f));

describe("guide content", () => {
  it("has unique ids", () => {
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
    expect(new Set(HINT_IDS).size).toBe(HINT_IDS.length);
  });

  it("covers every screen in each setup", () => {
    for (const screen of screens) {
      if (PENDING_SCREENS.includes(screen)) continue;
      for (const setup of COVERED) {
        if (QUICKBOOKS_ONLY.includes(screen) && (setup === "A" || setup === "D")) continue;
        const found = GUIDES.some(
          (g) => g.screens.includes(screen) && (g.setups === "all" || g.setups.includes(setup)) && g.audience.some((a) => openers(screen).includes(a)),
        );
        expect(found, `${screen} in setup ${setup}`).toBe(true);
      }
    }
  });

  it("links only to real pages", () => {
    for (const g of GUIDES) for (const s of g.steps) if (s.link) expect(route(s.link.path), `${g.id} ${s.link.path}`).toBe(true);
  });

  it("is written plainly", () => {
    const banned = /[—–]|\b(allocation|reconcile|reconciled|ledger|remit|payee|accrual|A\/R|sync|outbox|webhook|realm|API|debit|trial balance)\b|journal entry|you must by law/i;
    for (const g of GUIDES) {
      expect(g.steps.length, g.id).toBeGreaterThanOrEqual(2);
      expect(g.steps.length, g.id).toBeLessThanOrEqual(6);
      for (const text of [g.title, g.summary, ...g.steps.map((s) => s.text)]) {
        expect(text, g.id).not.toMatch(banned);
        expect(text.length, `${g.id}: ${text}`).toBeLessThanOrEqual(140);
      }
    }
    for (const h of HINTS) {
      expect(h.text, h.id).not.toMatch(banned);
      expect(h.text.length, h.id).toBeLessThanOrEqual(140);
    }
  });

  it("keeps QuickBooks words out of guides and hints that show without it", () => {
    const always = (setups: Guide["setups"]) => setups === "all" || setups.some((s) => s === "A" || s === "D");
    for (const g of GUIDES.filter((x) => always(x.setups))) expect(JSON.stringify(g), g.id).not.toMatch(/quickbooks/i);
    for (const h of HINTS.filter((x) => always(x.setups))) expect(h.text, h.id).not.toMatch(/quickbooks/i);
  });

  it("describes the month check and the year-end pack for HOA Connect's own books", () => {
    const month = GUIDES.find((g) => g.id === "month-check")!;
    expect(month.setups).toEqual(["A"]);
    expect(month.steps.map((s) => s.text)).toContain("A different person signs the month off. The person who checked it can't.");
    const year = GUIDES.find((g) => g.id === "year-end-a")!;
    expect(year.steps.map((s) => s.link?.path)).toContain("/finances/statements");
    expect(year.steps.map((s) => s.text).join(" ")).toContain("unpaid bills");
  });

  it("cites every law with a page and a date, unconfirmed until counsel answers", () => {
    for (const g of GUIDES.filter((x) => x.law)) {
      expect(g.law!.cite).toMatch(/^7(18|20)\./);
      expect(g.law!.url).toMatch(/leg\.state\.fl\.us.*\/07(18|20)\.\d+\.html$/);
      expect(g.law!.checked).toBe("2026-12-20");
      expect(g.law!.confirmed).toBe(false);
    }
  });

  it("asks for the reserve vote the way the transfer form does", () => {
    const form = readFileSync("app/components/Funds/FundTransfers.vue", "utf8");
    expect(form).toContain("Date of the vote");
    expect(form).toContain("Meeting and result");
    for (const id of ["fl-reserves-condo", "fl-reserves-hoa"]) {
      const steps = GUIDES.find((g) => g.id === id)!.steps.map((s) => s.text);
      expect(steps, id).toContain("Add the date of the vote, the meeting and the result to the transfer.");
    }
  });

  it("places every hint it has, and has every hint it places", () => {
    const used = [...app.matchAll(/<GuideHint\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]!);
    expect(used.filter((id) => !HINT_IDS.includes(id))).toEqual([]);
    expect(HINT_IDS.filter((id) => !used.includes(id))).toEqual([]);
  });

  it("puts How This Works on every screen that exists", () => {
    const placed = new Set([...app.matchAll(/<GuidePanel\b[^>]*\bscreen="([^"]+)"|\bguide="([^"]+)"/g)].map((m) => m[1] ?? m[2]));
    expect(screens.filter((s) => !PENDING_SCREENS.includes(s) && !placed.has(s))).toEqual([]);
  });
});
