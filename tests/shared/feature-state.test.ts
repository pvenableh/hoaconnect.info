/**
 * featureState: the two layers (org admin's toggle, operator's lock) and the
 * "off means off" sweep (docs/spec-calm-shell.md section 6a, 6e, Q1, Q4).
 */
import { isFloorFeature } from "#core/shared/finance/levels";
import { describe, it, expect } from "vitest";
import {
  featureState,
  featureIsOn,
  orgWithLockedKeys,
  FEATURE_PARENTS,
} from "#core/shared/features/feature-state";
import { ALL_MODULE_KEYS, MODULE_GROUPS } from "#core/app/composables/useModules";
import { NAV_ENTRIES } from "#core/shared/nav/registry";

const LOCK = { reason: "Not in your plan", locked_at: "2026-12-06T15:04:05Z", by: "ops-1" };
const AI_CHILDREN = ["ai_ask", "ai_draft", "ai_notices", "ai_director"];

// Finance keys are governed by the finance level (Setup, Funds) and have no row;
// `projects` has its row (spec Q9, P3c).
const EXEMPT_NEEDS = new Set(["funds", "receivables", "bank_feed", "quickbooks"]);

describe("featureState", () => {
  it("reads a missing key, a null org and a null column as on", () => {
    expect(featureState(null, "feed")).toEqual({ state: "on" });
    expect(featureState({ modules: null, feature_locks: null }, "ai")).toEqual({ state: "on" });
    expect(featureState({ modules: {} }, "ai_ask")).toEqual({ state: "on" });
  });

  it("keeps core apps on whatever is stored or locked", () => {
    const org = { modules: { home: false }, feature_locks: { home: LOCK, settings: LOCK } };
    for (const k of ["dashboard", "home", "settings"]) expect(featureState(org, k)).toEqual({ state: "on" });
  });

  it("an admin's toggle turns a key off", () => {
    expect(featureState({ modules: { polls: false } }, "polls")).toEqual({ state: "off" });
    expect(featureIsOn({ modules: { polls: false } }, "meetings")).toBe(true);
  });

  it("a lock beats the toggle and reads as locked with its reason", () => {
    const s = featureState({ modules: { polls: true }, feature_locks: { polls: LOCK } }, "polls");
    expect(s).toEqual({ state: "locked", reason: "Not in your plan", lockedAt: LOCK.locked_at, by: "ops-1" });
  });

  it("a locked parent locks its children with via and the parent's reason", () => {
    const org = { feature_locks: { ai: LOCK } };
    for (const c of AI_CHILDREN) {
      expect(featureState(org, c)).toMatchObject({ state: "locked", via: "ai", reason: "Not in your plan" });
    }
  });

  it("an off parent turns children off, and switching it back restores each child's own value", () => {
    const off = { modules: { ai: false, ai_draft: false } };
    expect(featureState(off, "ai_ask")).toEqual({ state: "off", via: "ai" });
    expect(featureState(off, "ai_draft")).toEqual({ state: "off", via: "ai" });
    const back = { modules: { ai: true, ai_draft: false } };
    expect(featureIsOn(back, "ai_ask")).toBe(true);
    expect(featureState(back, "ai_draft")).toEqual({ state: "off" });
  });

  it("a child's own lock wins over a parent that is on", () => {
    expect(featureState({ feature_locks: { ai_director: LOCK } }, "ai_director").state).toBe("locked");
    expect(featureIsOn({ feature_locks: { ai_director: LOCK } }, "ai_ask")).toBe(true);
  });

  it("keeps the finance level ceiling authoritative", () => {
    expect(featureIsOn({ modules: { finance_level: "records" } }, "payments")).toBe(false);
    expect(featureIsOn({ modules: { finance_level: "records" } }, "financial_reports")).toBe(true);
  });

  it("ignores malformed locks", () => {
    expect(featureIsOn({ feature_locks: "nope" }, "ai")).toBe(true);
    expect(featureIsOn({ feature_locks: { ai: null } }, "ai")).toBe(true);
  });

  it("reads client locked_keys as reason-less locks", () => {
    const org = orgWithLockedKeys({ modules: {}, locked_keys: ["ai", 3] });
    expect(featureState(org, "ai_ask")).toMatchObject({ state: "locked", via: "ai", reason: "" });
    expect(featureIsOn(orgWithLockedKeys({ modules: {} }), "ai")).toBe(true);
  });
});

describe("AI keys in MODULE_GROUPS", () => {
  it("adds the Assistant group with the master and four children", () => {
    const g = MODULE_GROUPS.find((x) => x.label === "Assistant")!;
    expect(g.modules.map((m) => m.key)).toEqual(["ai", ...AI_CHILDREN]);
    for (const m of g.modules.slice(1)) expect(m.parent).toBe("ai");
    expect(Object.keys(FEATURE_PARENTS).sort()).toEqual([...AI_CHILDREN].sort());
  });
});

describe("off means off", () => {
  it("every key in ALL_MODULE_KEYS reads off when switched off and locked when locked", () => {
    for (const key of ALL_MODULE_KEYS) {
      // Records' own feature is every level's floor and has no switch (spec-finance-levels §4).
      expect(featureIsOn({ modules: { [key]: false } }, key), `${key} off`).toBe(isFloorFeature(key));
      expect(featureState({ feature_locks: { [key]: LOCK } }, key).state, `${key} locked`).toBe("locked");
      expect(featureIsOn({}, key), `${key} default`).toBe(true);
    }
  });

  it("master off silences every child, and master locked locks every child", () => {
    for (const c of AI_CHILDREN) {
      expect(featureIsOn({ modules: { ai: false } }, c)).toBe(false);
      expect(featureState({ feature_locks: { ai: LOCK } }, c).state).toBe("locked");
    }
  });

  it("every module a nav entry needs has a switch row or is a named exemption", () => {
    const needed = new Set<string>();
    for (const e of NAV_ENTRIES) {
      for (const n of e.needs) {
        const m = (n as any).module;
        if (m) for (const k of Array.isArray(m) ? m : [m]) needed.add(k);
      }
    }
    const missing = [...needed].filter((k) => !ALL_MODULE_KEYS.includes(k) && !EXEMPT_NEEDS.has(k));
    expect(missing).toEqual([]);
    expect(needed.has("ai")).toBe(true); // ai-spend, conflict C6
  });
});
