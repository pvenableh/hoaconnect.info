import { describe, expect, it } from "vitest";
import {
  applyUsage, cleanLabel, cleanPhoneText, DEFAULT_MONTHLY_LIMIT_USD, effectiveLimit, isBlocked, isHardStopped, usageMonth, usagePercent,
  ALERT_RATIO, HARD_STOP_RATIO, HOLD_DAYS, MAX_CALL_SECONDS, MAX_MENU_TRIES, MENU_WAIT_SECONDS, RING_SECONDS, VOICEMAIL_MAX_SECONDS, VOICEMAIL_MIN_SECONDS,
} from "#core/shared/phone/limits";
import type { PhoneUsageRow } from "#core/shared/phone/types";

const JUNE = new Date("2026-06-15T12:00:00Z");
const JULY = new Date("2026-07-01T00:00:01Z");
const fresh: PhoneUsageRow = { usage_month: "2026-06", usage_usd: 0, alert_sent_month: null, blocked_month: null, monthly_limit_usd: null };

describe("constants", () => {
  it("match the spec", () => {
    expect([RING_SECONDS, MAX_CALL_SECONDS, MENU_WAIT_SECONDS, MAX_MENU_TRIES, VOICEMAIL_MAX_SECONDS, VOICEMAIL_MIN_SECONDS]).toEqual([25, 3600, 6, 3, 115, 3]);
    expect([DEFAULT_MONTHLY_LIMIT_USD, ALERT_RATIO, HARD_STOP_RATIO, HOLD_DAYS]).toEqual([15, 0.8, 2, 30]);
  });
});

describe("text limits", () => {
  it("greeting and after-hours: 1 to 300 characters", () => {
    expect(cleanPhoneText("  Hello  ")).toBe("Hello");
    expect(cleanPhoneText("")).toBeNull();
    expect(cleanPhoneText("   ")).toBeNull();
    expect(cleanPhoneText("x".repeat(300))).toHaveLength(300);
    expect(cleanPhoneText("x".repeat(301))).toBeNull();
    expect(cleanPhoneText(5)).toBeNull();
  });
  it("label: 1 to 40 characters", () => {
    expect(cleanLabel("the board president")).toBe("the board president");
    expect(cleanLabel("x".repeat(40))).toHaveLength(40);
    expect(cleanLabel("x".repeat(41))).toBeNull();
    expect(cleanLabel(" ")).toBeNull();
  });
});

describe("limit and percent", () => {
  it("uses the stored limit, else the default", () => {
    expect(effectiveLimit({ monthly_limit_usd: "30.00" })).toBe(30);
    expect(effectiveLimit({ monthly_limit_usd: null })).toBe(15);
    expect(effectiveLimit({ monthly_limit_usd: 0 })).toBe(15);
    expect(effectiveLimit(null, 20)).toBe(20);
  });
  it("percent is by month", () => {
    expect(usagePercent({ ...fresh, usage_usd: "7.5" }, JUNE)).toBe(50);
    expect(usagePercent({ ...fresh, usage_usd: 7.5 }, JULY)).toBe(0);
    expect(usagePercent(null, JUNE)).toBe(0);
  });
  it("blocked and hard stop", () => {
    expect(isBlocked({ ...fresh, blocked_month: "2026-06" }, JUNE)).toBe(true);
    expect(isBlocked({ ...fresh, blocked_month: "2026-06" }, JULY)).toBe(false);
    expect(isBlocked(null, JUNE)).toBe(false);
    expect(isHardStopped({ ...fresh, usage_usd: 29.99 }, JUNE)).toBe(false);
    expect(isHardStopped({ ...fresh, usage_usd: 30 }, JUNE)).toBe(true);
    expect(isHardStopped({ ...fresh, usage_usd: 100 }, JULY)).toBe(false);
    expect(isHardStopped(null, JUNE)).toBe(false);
  });
});

describe("applyUsage at 15 dollars", () => {
  it("79% does nothing", () => {
    const r = applyUsage(fresh, 11.85, JUNE);
    expect(r.events).toEqual([]);
    expect(r.patch).toMatchObject({ usage_month: "2026-06", usage_usd: 11.85 });
    expect(r.patch.alert_sent_month).toBeUndefined();
    expect(r.patch.blocked_month).toBeUndefined();
  });
  it("80% alerts", () => {
    const r = applyUsage(fresh, 12, JUNE);
    expect(r.events).toEqual(["alert"]);
    expect(r.patch.alert_sent_month).toBe("2026-06");
  });
  it("99% alerts and does not block", () => {
    const r = applyUsage(fresh, 14.85, JUNE);
    expect(r.events).toEqual(["alert"]);
    expect(r.patch.blocked_month).toBeUndefined();
  });
  it("100% blocks", () => {
    const r = applyUsage({ ...fresh, alert_sent_month: "2026-06" }, 15, JUNE);
    expect(r.events).toEqual(["blocked"]);
    expect(r.patch.blocked_month).toBe("2026-06");
  });
  it("200% blocks (once) and the hard stop follows from the figure", () => {
    const r = applyUsage({ ...fresh, alert_sent_month: "2026-06" }, 30, JUNE);
    expect(r.events).toEqual(["blocked"]);
    expect(isHardStopped({ ...fresh, usage_usd: r.patch.usage_usd }, JUNE)).toBe(true);
  });
  it("crossing both at once sends only the block, and marks the alert as sent", () => {
    const r = applyUsage(fresh, 16, JUNE);
    expect(r.events).toEqual(["blocked"]);
    expect(r.patch).toMatchObject({ blocked_month: "2026-06", alert_sent_month: "2026-06" });
  });
  it("events happen once a month", () => {
    const a = applyUsage(fresh, 12, JUNE);
    const after = { ...fresh, ...a.patch };
    expect(applyUsage(after, 13, JUNE).events).toEqual([]);
    const b = applyUsage(after, 15, JUNE);
    expect(b.events).toEqual(["blocked"]);
    expect(applyUsage({ ...after, ...b.patch }, 16, JUNE).events).toEqual([]);
  });
  it("a new month starts clean and alerts again", () => {
    const old = { ...fresh, usage_usd: 16, alert_sent_month: "2026-06", blocked_month: "2026-06" };
    const r = applyUsage(old, 1, JULY);
    expect(r.patch).toMatchObject({ usage_month: "2026-07", usage_usd: 1 });
    expect(r.events).toEqual([]);
    expect(isBlocked({ ...old, ...r.patch }, JULY)).toBe(false);
    expect(applyUsage({ ...old, ...r.patch }, 12, JULY).events).toEqual(["alert"]);
  });
  it("a raised limit clears the block", () => {
    const blocked = { ...fresh, usage_usd: 15, alert_sent_month: "2026-06", blocked_month: "2026-06", monthly_limit_usd: 30 };
    const r = applyUsage(blocked, 15, JUNE);
    expect(r.patch.blocked_month).toBeNull();
    expect(r.events).toEqual([]);
  });
  it("a raised limit alerts again only if the alert was not already sent", () => {
    const blocked = { ...fresh, alert_sent_month: "2026-06", blocked_month: "2026-06", monthly_limit_usd: 30 };
    expect(applyUsage(blocked, 24, JUNE).events).toEqual([]);
  });
  it("uses cents, not floats", () => {
    expect(applyUsage(fresh, 0.1 + 0.2 + 11.7, JUNE).events).toEqual(["alert"]); // 12.000000000000002
    expect(applyUsage({ ...fresh, monthly_limit_usd: 0.3 }, 0.1 + 0.2, JUNE).events).toEqual(["blocked"]);
  });
  it("usageMonth is UTC", () => {
    expect(usageMonth(new Date("2026-06-30T23:59:59-05:00"))).toBe("2026-07");
  });
});
