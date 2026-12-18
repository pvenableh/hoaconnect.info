import { linesToPause } from "#core/shared/billing/schedule-fund";
import { featureState } from "#core/shared/features/feature-state";
import { describe, expect, it } from "vitest";
import {
  FINANCE_FEATURES,
  FINANCE_LEVELS,
  featureOn,
  financeLevelOf,
  isFloorFeature,
  levelChange,
  levelIncludes,
  orgsToBill,
  type FinanceFeature,
  type FinanceLevel,
} from "../../core/shared/finance/levels";

const TABLE: Record<FinanceLevel, FinanceFeature[]> = {
  records: ["financial_reports"],
  collect: ["financial_reports", "payments", "expenses", "receivables"],
  track: ["financial_reports", "payments", "expenses", "receivables", "funds", "bank_feed", "quickbooks"],
};

const none = { openCharges: 0, activeSchedules: 0, fundsWithBalance: [] };

describe("levelIncludes", () => {
  for (const level of Object.keys(TABLE) as FinanceLevel[]) {
    for (const f of FINANCE_FEATURES) {
      it(`${level} ${TABLE[level].includes(f) ? "includes" : "excludes"} ${f}`, () => {
        expect(levelIncludes(level, f)).toBe(TABLE[level].includes(f));
      });
    }
  }
  it("FINANCE_LEVELS lists the same features, in order records to track", () => {
    expect(FINANCE_LEVELS.map((l) => l.key)).toEqual(["records", "collect", "track"]);
    for (const l of FINANCE_LEVELS) expect([...l.features].sort()).toEqual([...TABLE[l.key]].sort());
  });
});

describe("financeLevelOf", () => {
  it("reads collect when unset, unknown or malformed", () => {
    expect(financeLevelOf(undefined)).toBe("collect");
    expect(financeLevelOf(null)).toBe("collect");
    expect(financeLevelOf({})).toBe("collect");
    expect(financeLevelOf({ finance_level: "platinum" })).toBe("collect");
    expect(financeLevelOf({ finance_level: true })).toBe("collect");
  });
  it("reads a stored level", () => {
    expect(financeLevelOf({ finance_level: "records" })).toBe("records");
    expect(financeLevelOf({ finance_level: "track" })).toBe("track");
  });
});

describe("featureOn", () => {
  it("follows the level for each finance feature", () => {
    for (const level of Object.keys(TABLE) as FinanceLevel[]) {
      for (const f of FINANCE_FEATURES) {
        expect(featureOn({ finance_level: level }, f)).toBe(TABLE[level].includes(f));
      }
    }
  });
  it("a toggle set to false turns a feature off inside its level", () => {
    expect(featureOn({ finance_level: "track", funds: false }, "funds")).toBe(false);
    expect(featureOn({ finance_level: "collect", payments: false }, "payments")).toBe(false);
    expect(featureOn({ finance_level: "collect", payments: false }, "expenses")).toBe(true);
  });
  it("reports are the floor: a stored false never turns them off", () => {
    expect(featureOn({ finance_level: "records", financial_reports: false }, "financial_reports")).toBe(true);
    expect(featureOn({ finance_level: "collect", financial_reports: false }, "financial_reports")).toBe(true);
    expect(featureOn({ finance_level: "track", financial_reports: false }, "financial_reports")).toBe(true);
    expect(isFloorFeature("financial_reports")).toBe(true);
    expect(isFloorFeature("payments")).toBe(false);
  });
  it("an operator lock still turns the floor off", () => {
    const modules = { finance_level: "records", financial_reports: false };
    expect(featureState({ modules }, "financial_reports").state).toBe("on");
    expect(featureState({ modules, feature_locks: { financial_reports: { reason: "x", locked_at: "" } } }, "financial_reports").state).toBe("locked");
  });
  it("a toggle set to true cannot lift a feature above the level", () => {
    expect(featureOn({ finance_level: "collect", funds: true }, "funds")).toBe(false);
    expect(featureOn({ finance_level: "records", payments: true }, "payments")).toBe(false);
  });
  it("receivables is on at Collect and Track, off at Records", () => {
    expect(featureOn({ finance_level: "collect" }, "receivables")).toBe(true);
    expect(featureOn({ finance_level: "track" }, "receivables")).toBe(true);
    expect(featureOn({ finance_level: "records" }, "receivables")).toBe(false);
  });
  it("unset level reads collect", () => {
    expect(featureOn({}, "payments")).toBe(true);
    expect(featureOn({}, "funds")).toBe(false);
    expect(featureOn(null, "expenses")).toBe(true);
  });
  it("non-finance keys keep today's rule, whatever the level", () => {
    expect(featureOn({ finance_level: "records" }, "access")).toBe(true);
    expect(featureOn({ finance_level: "records", access: false }, "access")).toBe(false);
    expect(featureOn({ access: null }, "access")).toBe(true);
    expect(featureOn(undefined, "cameras")).toBe(true);
    expect(featureOn("nope", "cameras")).toBe(true);
  });
});

describe("levelChange", () => {
  it("same level changes nothing", () => {
    expect(levelChange("collect", "collect", none)).toEqual({ allowed: true, hides: [], warnings: [] });
  });
  it("moving up hides nothing and warns of nothing", () => {
    const r = levelChange("records", "track", none);
    expect(r).toMatchObject({ allowed: true, hides: [], warnings: [] });
  });
  it("Track to Collect hides the fund surfaces and names funds still holding money", () => {
    const r = levelChange("track", "collect", {
      ...none,
      fundsWithBalance: [{ name: "Roof Reserve", cents: 1250000 }, { name: "Pool", cents: 0 }],
    });
    expect(r.allowed).toBe(true);
    expect(r.hides).toEqual(["funds", "bank_feed", "quickbooks"]);
    expect(r.warnings.some((w) => w.includes("Roof Reserve") && w.includes("$12,500.00"))).toBe(true);
    expect(r.warnings.some((w) => w.includes("Pool"))).toBe(false);
    // Decided 5 (spec-bank-accounts): the bank stays connected, and billed, until an admin disconnects it.
    expect(r.warnings.some((w) => w.includes("disconnect it under Setup, Bank accounts"))).toBe(true);
  });
  it("lowering from Track names the dues lines that will stop (plan-payments-easy Decided 13)", () => {
    const funds = [
      { id: "op", kind: "operating", name: "Operating" },
      { id: "res", kind: "reserve", name: "Reserve" },
    ];
    const pausing = linesToPause(funds, [
      { status: "active", fund: "res" },
      { status: "active", fund: { id: "res" } },
      { status: "paused", fund: "res" },
      { status: "active", fund: "op" },
      { status: "active", fund: null },
    ]);
    expect(pausing).toEqual([{ name: "Reserve", lines: 2 }]);
    const r = levelChange("track", "collect", { ...none, linesToPause: pausing });
    expect(r.warnings).toContain("2 dues lines bill Reserve and will stop until funds are back. Months that fall due meanwhile are never billed.");
    expect(levelChange("collect", "track", { ...none, linesToPause: pausing }).warnings).toEqual([]);
  });
  it("Collect to Records is refused while charges are open", () => {
    const r = levelChange("collect", "records", { ...none, openCharges: 3 });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("3 open charges");
  });
  it("Collect to Records is refused while schedules are active", () => {
    const r = levelChange("track", "records", { ...none, activeSchedules: 1 });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("1 active billing schedule");
  });
  it("Records is allowed once nothing is open, with the hidden surfaces listed", () => {
    const r = levelChange("collect", "records", none);
    expect(r.allowed).toBe(true);
    expect(r.hides).toEqual(["payments", "expenses", "receivables"]);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it("open charges do not block moving to Collect", () => {
    expect(levelChange("track", "collect", { ...none, openCharges: 9 }).allowed).toBe(true);
  });
});

describe("orgsToBill", () => {
  it("skips a Records org and one with payments off", () => {
    const orgs = [
      { id: "a", modules: { finance_level: "records" } },
      { id: "b", modules: { finance_level: "collect" } },
      { id: "c", modules: {} },
      { id: "d", modules: { finance_level: "track", payments: false } },
      { id: "e", modules: null },
      { id: "f" },
    ];
    expect(orgsToBill(orgs).map((o) => o.id)).toEqual(["b", "c", "e", "f"]);
  });
});
