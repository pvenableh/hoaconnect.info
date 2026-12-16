/**
 * What the phone add-ons do to the line (docs/spec-phone-line.md §11.2, §11.3).
 * Twilio is a stub; `events` is the order of every write and Twilio call.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, SUB_SID, NUMBER_SID, db, events, stubPhoneGlobals, twilio } from "./__fixtures__/phone-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-db")).sdkMock);
vi.mock("twilio", async () => (await import("./__fixtures__/phone-db")).twilioModule());
vi.mock("#core/server/utils/directus-graphql", async () => ({ readItemsBatch: (await import("./__fixtures__/phone-db")).fakeBatch }));
const renderLineVoice = vi.fn(async (_org: string) => {});
vi.mock("#core/server/utils/phone-voice", () => ({ renderLineVoice: (o: string) => renderLineVoice(o), speak: vi.fn() }));

const life = await import("#core/server/utils/phone-lifecycle");

const line = () => db.rows("phone_lines")[0];
const account = () => db.rows("phone_accounts")[0];
const ON = { phone_line: true };
const OFF = {};

function seed(state: string, over: { line?: object; account?: object } = {}) {
  db.rows("phone_lines").push({ id: "line-1", organization: ORG, state, phone_number: state === "released" ? null : "+15105550142", twilio_number_sid: state === "released" ? null : NUMBER_SID, ...over.line });
  db.rows("phone_accounts").push({
    id: "pa-1",
    organization: ORG,
    twilio_subaccount_sid: SUB_SID,
    twilio_subaccount_status: state === "suspended" || state === "released" ? "suspended" : "active",
    suspended_at: null,
    ...over.account,
  });
}

beforeEach(() => {
  stubPhoneGlobals();
  renderLineVoice.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the line goes off", () => {
  it("writes suspended, and the hold, before it calls Twilio, then suspends the sub-account", async () => {
    seed("active");
    await life.applyPhoneAddonChange(ORG, ON, OFF);
    const lineWrite = events.findIndex((e) => e.startsWith("update:phone_lines:state"));
    const holdWrite = events.findIndex((e) => e.startsWith("update:phone_accounts:suspended_at"));
    const twilioCall = events.indexOf("twilio:account:suspended");
    expect(lineWrite).toBeGreaterThanOrEqual(0);
    expect(holdWrite).toBeGreaterThanOrEqual(0);
    expect(twilioCall).toBeGreaterThan(lineWrite);
    expect(twilioCall).toBeGreaterThan(holdWrite);
    expect(line().state).toBe("suspended");
    expect(line().phone_number).toBe("+15105550142");
    expect(Date.parse(account().suspended_at)).toBeGreaterThan(Date.now() - 5000);
    expect(account().twilio_subaccount_status).toBe("suspended");
    expect(twilio.accountsUpdate).toHaveBeenCalledWith(SUB_SID, { status: "suspended" });
  });

  it("a Twilio failure does not throw, and leaves the line suspended for the sweep", async () => {
    seed("active");
    twilio.accountsUpdate.mockRejectedValue({ status: 500, code: 20500 });
    await expect(life.applyPhoneAddonChange(ORG, ON, OFF)).resolves.toBeUndefined();
    await expect(life.onPhoneLineOff(ORG)).resolves.toBeUndefined();
    expect(line().state).toBe("suspended");
    expect(account().twilio_subaccount_status).toBe("active");
  });

  it("never throws out of applyPhoneAddonChange, even when Directus is down", async () => {
    seed("active");
    db.failReads = true;
    await expect(life.applyPhoneAddonChange(ORG, ON, OFF)).resolves.toBeUndefined();
  });

  it("does nothing for a community that never bought a number, or has released it", async () => {
    await life.onPhoneLineOff(ORG);
    seed("released");
    account().twilio_subaccount_status = "suspended";
    await life.onPhoneLineOff(ORG);
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
    expect(line().state).toBe("released");
    expect(account().suspended_at).toBeNull();
  });

  it("does nothing for a number still being bought", async () => {
    seed("pending");
    await life.onPhoneLineOff(ORG);
    expect(line().state).toBe("pending");
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("a repeat keeps the first start of the hold, and a retry still suspends a sub-account that is behind", async () => {
    seed("suspended", { account: { suspended_at: "2026-12-01T00:00:00.000Z", twilio_subaccount_status: "active" } });
    await life.onPhoneLineOff(ORG);
    expect(account().suspended_at).toBe("2026-12-01T00:00:00.000Z");
    expect(account().twilio_subaccount_status).toBe("suspended");
    twilio.accountsUpdate.mockClear();
    await life.onPhoneLineOff(ORG);
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("a new hold after an old release starts afresh", async () => {
    seed("active", { account: { suspended_at: "2026-01-01T00:00:00.000Z" } });
    await life.onPhoneLineOff(ORG);
    expect(account().suspended_at).not.toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("the line comes back on", () => {
  it("within the hold, reactivates the sub-account first, then the line is active and the hold clears", async () => {
    seed("suspended", { account: { suspended_at: "2026-12-10T00:00:00.000Z" } });
    await life.applyPhoneAddonChange(ORG, OFF, ON);
    expect(events.indexOf("twilio:account:active")).toBeLessThan(events.findIndex((e) => e.startsWith("update:phone_lines:state")));
    expect(line().state).toBe("active");
    expect(line().phone_number).toBe("+15105550142");
    expect(account().twilio_subaccount_status).toBe("active");
    expect(account().suspended_at).toBeNull();
  });

  it("if reactivating fails the line stays suspended for the sweep", async () => {
    seed("suspended", { account: { suspended_at: "2026-12-10T00:00:00.000Z" } });
    twilio.accountsUpdate.mockRejectedValue({ status: 500 });
    await expect(life.applyPhoneAddonChange(ORG, OFF, ON)).resolves.toBeUndefined();
    expect(line().state).toBe("suspended");
    expect(account().suspended_at).toBe("2026-12-10T00:00:00.000Z");
  });

  it("after the number was released, leaves the line released and calls nothing", async () => {
    seed("released", { account: { suspended_at: null } });
    await life.applyPhoneAddonChange(ORG, OFF, ON);
    expect(line().state).toBe("released");
    expect(line().phone_number).toBeNull();
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("with no line at all, does nothing until a number is bought", async () => {
    await life.applyPhoneAddonChange(ORG, OFF, ON);
    expect(db.rows("phone_lines")).toHaveLength(0);
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("heals an active line whose sub-account is still suspended", async () => {
    seed("active", { account: { twilio_subaccount_status: "suspended" } });
    await life.onPhoneLineOn(ORG);
    expect(account().twilio_subaccount_status).toBe("active");
    expect(line().state).toBe("active");
  });
});

describe("the custom voice", () => {
  it("turning it on renders the line's prompts", async () => {
    seed("active");
    await life.applyPhoneAddonChange(ORG, ON, { phone_line: true, phone_voice: true });
    expect(renderLineVoice).toHaveBeenCalledWith(ORG);
  });

  it("turning it off calls nothing", async () => {
    seed("active");
    await life.applyPhoneAddonChange(ORG, { phone_line: true, phone_voice: true }, ON);
    expect(renderLineVoice).not.toHaveBeenCalled();
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("a replay (nothing changed) calls nothing", async () => {
    seed("active");
    await life.applyPhoneAddonChange(ORG, ON, ON);
    expect(events).toEqual([]);
  });
});
