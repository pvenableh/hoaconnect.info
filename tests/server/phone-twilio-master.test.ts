/**
 * The platform's Twilio account and each community's sub-account
 * (docs/spec-phone-line.md §10.4, §11, decisions 12 and 13). Twilio is a stub.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_URL, MAIN_SID, MAIN_TOKEN, NUMBER_SID, ORG, OTHER, SUB_SID, config, db, events, stubPhoneGlobals, twilio } from "./__fixtures__/phone-db";
import { connectionKeysFromRuntime, openSecret } from "#core/server/utils/connection-secrets";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-db")).sdkMock);
vi.mock("twilio", async () => (await import("./__fixtures__/phone-db")).twilioModule());

const m = await import("#core/server/utils/twilio-master");

beforeEach(() => {
  stubPhoneGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const accountRow = () => db.rows("phone_accounts").find((r) => r.organization === ORG);

describe("getOrCreateSubAccount", () => {
  it("creates the sub-account once, seals its token, and reuses it after", async () => {
    const first = await m.getOrCreateSubAccount(ORG);
    const second = await m.getOrCreateSubAccount(ORG);
    expect(first.accountSid).toBe(SUB_SID);
    expect(second.accountSid).toBe(SUB_SID);
    expect(twilio.accountsCreate).toHaveBeenCalledTimes(1);
    expect(twilio.accountsCreate).toHaveBeenCalledWith({ friendlyName: `HOA Connect ${ORG}` });
    expect(db.rows("phone_accounts")).toHaveLength(1);
    const row = accountRow()!;
    expect(row.twilio_subaccount_status).toBe("active");
    expect(row.twilio_subaccount_token).toMatch(/^cs1\./);
    expect(JSON.stringify(row)).not.toContain("sub-token-secret");
    expect(row.key_version).toBe(connectionKeysFromRuntime().current.version);
  });

  it("stores a token that opens only for its own community", async () => {
    await m.getOrCreateSubAccount(ORG);
    const keys = connectionKeysFromRuntime();
    expect(openSecret(accountRow()!.twilio_subaccount_token, ORG, keys)).toBe("sub-token-secret");
    expect(() => openSecret(accountRow()!.twilio_subaccount_token, OTHER, keys)).toThrow();
  });

  it("throws on a failed read and creates nothing", async () => {
    db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID });
    db.failReads = true;
    await expect(m.getOrCreateSubAccount(ORG)).rejects.toThrow("directus down");
    expect(twilio.accountsCreate).not.toHaveBeenCalled();
    expect(twilio.accountsList).not.toHaveBeenCalled();
  });

  it("finds an orphan by its name instead of creating a second account", async () => {
    twilio.accountsList.mockResolvedValue([{ sid: SUB_SID, authToken: "orphan-token", status: "active" }]);
    const out = await m.getOrCreateSubAccount(ORG);
    expect(out.accountSid).toBe(SUB_SID);
    expect(twilio.accountsList).toHaveBeenCalledWith({ friendlyName: `HOA Connect ${ORG}`, limit: 5 });
    expect(twilio.accountsCreate).not.toHaveBeenCalled();
    expect(openSecret(accountRow()!.twilio_subaccount_token, ORG, connectionKeysFromRuntime())).toBe("orphan-token");
  });

  it("ignores a closed account of the same name", async () => {
    twilio.accountsList.mockResolvedValue([{ sid: `AC${"9".repeat(32)}`, authToken: "dead", status: "closed" }]);
    await m.getOrCreateSubAccount(ORG);
    expect(twilio.accountsCreate).toHaveBeenCalledTimes(1);
  });

  it("does not create at Twilio when the sealing key is missing", async () => {
    config.connectionsSecretKey = "";
    await expect(m.getOrCreateSubAccount(ORG)).rejects.toThrow();
    expect(twilio.accountsCreate).not.toHaveBeenCalled();
    expect(db.rows("phone_accounts")).toHaveLength(0);
  });

  it("reactivates a suspended sub-account before it is used", async () => {
    db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_status: "suspended" });
    await m.getOrCreateSubAccount(ORG);
    expect(twilio.accountsUpdate).toHaveBeenCalledWith(SUB_SID, { status: "active" });
    expect(db.rows("phone_accounts")[0].twilio_subaccount_status).toBe("active");
  });
});

describe("clients use the platform's credentials", () => {
  it("scopes a sub-account client with accountSid and the main credentials", () => {
    m.getSubClient(SUB_SID);
    expect(twilio.ctorArgs.at(-1)).toEqual({ sid: MAIN_SID, token: MAIN_TOKEN, opts: { accountSid: SUB_SID } });
  });

  it("is 503 not_configured without credentials", () => {
    config.twilioAuthToken = "";
    expect(() => m.getMasterClient()).toThrow(expect.objectContaining({ statusCode: 503, data: { reason: "not_configured" } }));
    expect(m.isTwilioConfigured()).toBe(false);
  });

  it("is configured only with credentials, the sealing key and an https APP_URL", () => {
    expect(m.isPhoneConfigured()).toBe(true);
    config.connectionsSecretKey = "";
    expect(m.isPhoneConfigured()).toBe(false);
    config.connectionsSecretKey = "x";
    expect(m.isPhoneConfigured()).toBe(false);
  });

  it("is not configured on an http or missing APP_URL", () => {
    config.public = { appUrl: "http://localhost:3000" };
    expect(m.isPhoneConfigured()).toBe(false);
    config.public = { appUrl: "" };
    expect(m.isPhoneConfigured()).toBe(false);
    expect(() => m.twilioApiBase()).toThrow(expect.objectContaining({ statusCode: 503 }));
  });

  it("builds addresses from APP_URL only", () => {
    config.public = { appUrl: "https://app.example.test/some/path?x=1" };
    expect(m.twilioApiBase()).toBe(`${APP_URL}/api/twilio`);
    expect(m.phoneVoiceUrl("a b")).toBe(`${APP_URL}/api/twilio/voice?line=a%20b`);
  });
});

describe("numbers", () => {
  it("searches local numbers with voice, up to 20, and labels them", async () => {
    twilio.numbersList.mockResolvedValue([{ phoneNumber: "+15105550142", locality: "Oakland", region: "CA" }, { phoneNumber: "+15105550143", locality: "", region: "CA" }]);
    const out = await m.searchNumbers("510");
    expect(twilio.numbersList).toHaveBeenCalledWith({ areaCode: 510, voiceEnabled: true, limit: 20 });
    expect(out).toEqual([
      { number: "+15105550142", label: "(510) 555-0142", place: "Oakland, CA" },
      { number: "+15105550143", label: "(510) 555-0143", place: "CA" },
    ]);
    expect(twilio.accountsCreate).not.toHaveBeenCalled();
  });

  it("refuses an area code that is not three digits", async () => {
    await expect(m.searchNumbers("51")).rejects.toMatchObject({ statusCode: 400, data: { reason: "area_code" } });
    await expect(m.searchNumbers("1x0")).rejects.toMatchObject({ statusCode: 400 });
  });

  it("buys on the sub-account and points the voice URL at the line", async () => {
    const out = await m.buyNumber(ORG, { phoneNumber: "+15105550142", lineId: "line-uuid-1234" });
    expect(out).toEqual({ sid: NUMBER_SID, phoneNumber: "+15105550142" });
    expect(twilio.numbersCreate).toHaveBeenCalledWith({
      phoneNumber: "+15105550142",
      friendlyName: "HOA Connect line line-uui",
      voiceUrl: `${APP_URL}/api/twilio/voice?line=line-uuid-1234`,
      voiceMethod: "POST",
    });
    expect(twilio.ctorArgs.at(-1)!.opts).toEqual({ accountSid: SUB_SID });
  });

  it("sorts Twilio's failures: 21422 and 21452 are number_taken, the rest provider", () => {
    expect(m.classifyTwilioError({ code: 21422, status: 400 })).toEqual({ reason: "number_taken", code: 21422, status: 400 });
    expect(m.classifyTwilioError({ code: 21452 }).reason).toBe("number_taken");
    expect(m.classifyTwilioError({ code: 20003, status: 401 }).reason).toBe("provider");
    expect(m.classifyTwilioError(new Error("boom"))).toEqual({ reason: "provider", code: null, status: null });
  });

  it("logs a failure as a code, never its message", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    m.logTwilioFailure("buy", Object.assign(new Error("secret message with +15105550142"), { code: 21422, status: 400 }));
    expect(spy.mock.calls.flat().join(" ")).toBe("[twilio] buy failed: code 21422, status 400");
  });

  it("finds a number already on the sub-account", async () => {
    db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_status: "active" });
    twilio.ownedList.mockResolvedValue([{ sid: NUMBER_SID, phoneNumber: "+15105550142" }]);
    expect(await m.findOwnedNumber(ORG, "+15105550142")).toEqual({ sid: NUMBER_SID, phoneNumber: "+15105550142" });
    twilio.ownedList.mockResolvedValue([]);
    expect(await m.findOwnedNumber(ORG, "+15105550143")).toBeNull();
    expect(await m.findOwnedNumber(OTHER, "+15105550143")).toBeNull();
  });
});

describe("releaseNumber", () => {
  beforeEach(() => {
    db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_status: "active" });
  });

  it("removes the number with the platform's credentials on the sub-account", async () => {
    await m.releaseNumber(ORG, NUMBER_SID);
    expect(twilio.numbersRemove).toHaveBeenCalledWith(NUMBER_SID);
    expect(twilio.ctorArgs.at(-1)).toEqual({ sid: MAIN_SID, token: MAIN_TOKEN, opts: { accountSid: SUB_SID } });
  });

  it("counts a 404 as done", async () => {
    twilio.numbersRemove.mockRejectedValue({ status: 404 });
    await expect(m.releaseNumber(ORG, NUMBER_SID)).resolves.toBeUndefined();
  });

  it("throws when Twilio refuses on an active account", async () => {
    twilio.numbersRemove.mockRejectedValue({ status: 500, code: 20500 });
    await expect(m.releaseNumber(ORG, NUMBER_SID)).rejects.toMatchObject({ status: 500 });
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("when refused on a suspended account, reactivates, removes and suspends again", async () => {
    db.rows("phone_accounts")[0].twilio_subaccount_status = "suspended";
    twilio.numbersRemove.mockImplementationOnce(async () => {
      throw { status: 403, code: 20003 };
    });
    await m.releaseNumber(ORG, NUMBER_SID);
    expect(twilio.numbersRemove).toHaveBeenCalledTimes(2);
    expect(twilio.accountsUpdate.mock.calls.map((c) => c[1].status)).toEqual(["active", "suspended"]);
    expect(db.rows("phone_accounts")[0].twilio_subaccount_status).toBe("suspended");
  });

  it("suspends again even when the second removal fails", async () => {
    db.rows("phone_accounts")[0].twilio_subaccount_status = "suspended";
    twilio.numbersRemove.mockRejectedValue({ status: 500 });
    await expect(m.releaseNumber(ORG, NUMBER_SID)).rejects.toMatchObject({ status: 500 });
    expect(twilio.accountsUpdate.mock.calls.map((c) => c[1].status)).toEqual(["active", "suspended"]);
  });

  it("refuses a value that is not a number SID", async () => {
    await expect(m.releaseNumber(ORG, "../x")).rejects.toThrow();
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(events.some((e) => e.startsWith("twilio:"))).toBe(false);
  });
});
