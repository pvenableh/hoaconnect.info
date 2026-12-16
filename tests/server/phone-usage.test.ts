/**
 * Usage and the monthly limit (docs/spec-phone-line.md §12). The thresholds are
 * tested in tests/shared/phone/limits.test.ts; this is the Twilio and Directus side.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_URL, ORG, SUB_SID, config, db, stubPhoneGlobals, twilio } from "./__fixtures__/phone-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-db")).sdkMock);
vi.mock("twilio", async () => (await import("./__fixtures__/phone-db")).twilioModule());
const notifyPhoneUsage = vi.fn(async (_org: string, _event: string) => {});
vi.mock("#core/server/utils/phone-notify", () => ({ notifyPhoneUsage: (o: string, e: string) => notifyPhoneUsage(o, e), deliverVoicemail: vi.fn() }));

const acct = await import("#core/server/utils/phone-account");

const NOW = new Date("2026-12-16T12:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const row = () => db.rows("phone_accounts")[0];

beforeEach(() => {
  stubPhoneGlobals();
  notifyPhoneUsage.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_status: "active", usage_month: null, usage_usd: 0 });
});

describe("refreshUsage", () => {
  it("reads Twilio's total price for the sub-account and writes the figures", async () => {
    twilio.usageList.mockResolvedValue([{ price: "4.50" }]);
    const out = await acct.refreshUsage(ORG, { now: NOW });
    expect(twilio.usageList).toHaveBeenCalledWith({ category: "totalprice", limit: 1 });
    expect(twilio.ctorArgs.at(-1)!.opts).toEqual({ accountSid: SUB_SID });
    expect(row()).toMatchObject({ usage_month: "2026-12", usage_usd: 4.5, usage_checked_at: NOW.toISOString() });
    expect(out!.usage_usd).toBe(4.5);
    expect(notifyPhoneUsage).not.toHaveBeenCalled();
  });

  it("reads at most every 10 minutes unless forced", async () => {
    await acct.refreshUsage(ORG, { now: NOW });
    expect(twilio.usageList).toHaveBeenCalledTimes(1);
    await acct.refreshUsage(ORG, { now: new Date(NOW.getTime() + 9 * 60_000) });
    expect(twilio.usageList).toHaveBeenCalledTimes(1);
    await acct.refreshUsage(ORG, { now: new Date(NOW.getTime() + 9 * 60_000), force: true });
    expect(twilio.usageList).toHaveBeenCalledTimes(2);
    await acct.refreshUsage(ORG, { now: new Date(NOW.getTime() + 20 * 60_000) });
    expect(twilio.usageList).toHaveBeenCalledTimes(3);
  });

  it("reads again in a new month even inside 10 minutes", async () => {
    Object.assign(row(), { usage_month: "2026-11", usage_checked_at: minutesAgo(1) });
    await acct.refreshUsage(ORG, { now: NOW });
    expect(twilio.usageList).toHaveBeenCalledTimes(1);
    expect(row().usage_month).toBe("2026-12");
  });

  it("uses an account it was handed without reading Directus", async () => {
    db.failReads = true;
    twilio.usageList.mockResolvedValue([{ price: "1" }]);
    const out = await acct.refreshUsage(ORG, { now: NOW, account: { ...row() } });
    expect(out!.usage_usd).toBe(1);
  });

  it("at 80% marks the alert and notifies once; at 100% blocks and notifies once", async () => {
    twilio.usageList.mockResolvedValue([{ price: "12" }]);
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(row().alert_sent_month).toBe("2026-12");
    expect(notifyPhoneUsage.mock.calls).toEqual([[ORG, "alert"]]);
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(notifyPhoneUsage).toHaveBeenCalledTimes(1);
    twilio.usageList.mockResolvedValue([{ price: "15.20" }]);
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(row().blocked_month).toBe("2026-12");
    expect(notifyPhoneUsage.mock.calls.at(-1)).toEqual([ORG, "blocked"]);
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(notifyPhoneUsage).toHaveBeenCalledTimes(2);
  });

  it("uses the community's own limit, else the environment's, else $15", async () => {
    twilio.usageList.mockResolvedValue([{ price: "10" }]);
    config.phoneMonthlyLimitUsd = "10";
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(row().blocked_month).toBe("2026-12");
    Object.assign(row(), { monthly_limit_usd: "40.00" });
    await acct.refreshUsage(ORG, { now: NOW, force: true });
    expect(row().blocked_month).toBeNull();
    expect(acct.phoneLimitUsd(row())).toBe(40);
    expect(acct.phoneEnvLimit()).toBe(10);
    config.phoneMonthlyLimitUsd = "nonsense";
    expect(acct.phoneEnvLimit()).toBe(15);
  });

  it("a Twilio failure leaves the last figures and does not throw", async () => {
    Object.assign(row(), { usage_month: "2026-12", usage_usd: 3, usage_checked_at: minutesAgo(30) });
    twilio.usageList.mockRejectedValue({ status: 500 });
    const out = await acct.refreshUsage(ORG, { now: NOW });
    expect(out!.usage_usd).toBe(3);
    expect(row()).toMatchObject({ usage_usd: 3, usage_checked_at: minutesAgo(30) });
  });

  it("a notice that fails does not undo the figures", async () => {
    twilio.usageList.mockResolvedValue([{ price: "15" }]);
    notifyPhoneUsage.mockRejectedValueOnce(new Error("mail down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(acct.refreshUsage(ORG, { now: NOW, force: true })).resolves.toBeTruthy();
    expect(row().blocked_month).toBe("2026-12");
  });

  it("does nothing for a community with no account row or no sub-account", async () => {
    db.rows("phone_accounts").length = 0;
    expect(await acct.refreshUsage(ORG, { now: NOW })).toBeNull();
    db.rows("phone_accounts").push({ id: "pa-2", organization: ORG, twilio_subaccount_sid: null });
    await acct.refreshUsage(ORG, { now: NOW });
    expect(twilio.usageList).not.toHaveBeenCalled();
  });
});

describe("ensureUsageTriggers", () => {
  const values = () => twilio.triggersCreate.mock.calls.map((c) => c[0]);

  it("makes the 80% and 100% monthly triggers once", async () => {
    expect(await acct.ensureUsageTriggers(ORG)).toBe(true);
    expect(values()).toEqual([
      expect.objectContaining({ triggerValue: "12.00", usageCategory: "totalprice", triggerBy: "price", recurring: "monthly", callbackMethod: "POST", callbackUrl: `${APP_URL}/api/twilio/usage-trigger` }),
      expect.objectContaining({ triggerValue: "15.00", usageCategory: "totalprice", triggerBy: "price", recurring: "monthly", callbackMethod: "POST" }),
    ]);
    expect(row()).toMatchObject({ triggers_limit_usd: 15 });
    expect(row().alert_trigger_sid).toMatch(/^UT/);
    expect(row().limit_trigger_sid).toMatch(/^UT/);
    expect(await acct.ensureUsageTriggers(ORG)).toBe(true);
    expect(twilio.triggersCreate).toHaveBeenCalledTimes(2);
    expect(twilio.triggersRemove).not.toHaveBeenCalled();
  });

  it("re-makes them, removing the old ones, when the limit changes", async () => {
    await acct.ensureUsageTriggers(ORG);
    const [oldAlert, oldLimit] = [row().alert_trigger_sid, row().limit_trigger_sid];
    row().monthly_limit_usd = "20.50";
    await acct.ensureUsageTriggers(ORG);
    expect(twilio.triggersRemove.mock.calls.map((c) => c[0])).toEqual([oldAlert, oldLimit]);
    expect(values().slice(2).map((v) => v.triggerValue)).toEqual(["16.40", "20.50"]);
    expect(row().triggers_limit_usd).toBe(20.5);
    expect(row().alert_trigger_sid).not.toBe(oldAlert);
  });

  it("treats a stored limit that Directus sends as text as the same limit", async () => {
    Object.assign(row(), { alert_trigger_sid: `UT${"1".repeat(32)}`, limit_trigger_sid: `UT${"2".repeat(32)}`, triggers_limit_usd: "15.00" });
    await acct.ensureUsageTriggers(ORG);
    expect(twilio.triggersCreate).not.toHaveBeenCalled();
  });

  it("a Twilio failure is not fatal and records nothing", async () => {
    twilio.triggersCreate.mockRejectedValue({ status: 500 });
    expect(await acct.ensureUsageTriggers(ORG)).toBe(false);
    expect(row().triggers_limit_usd).toBeUndefined();
    expect(row().alert_trigger_sid).toBeUndefined();
  });

  it("does nothing without a sub-account", async () => {
    row().twilio_subaccount_sid = null;
    expect(await acct.ensureUsageTriggers(ORG)).toBe(false);
    expect(twilio.triggersCreate).not.toHaveBeenCalled();
  });
});
