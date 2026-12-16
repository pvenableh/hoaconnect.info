/**
 * The phone line's org routes (docs/spec-phone-line.md §10, §16 PH.5): who may
 * ask, the add-on gate, the buy and release writes, the choices, the call list
 * and a voicemail's audience, and the recording address. Twilio, Stripe and
 * ElevenLabs are stubs; Directus is an in-memory fake.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINE_NUMBER, NUMBER_SID, ORG, PHONES, REC_SID, SUB_SID, SUB_TOKEN_SEALED, WHO, reset, stubPhoneGlobals, world, type Persona } from "./__fixtures__/phone-org-db";

const tw = vi.hoisted(() => ({
  configured: true,
  searchNumbers: vi.fn(),
  buyNumber: vi.fn(),
  getOrCreateSubAccount: vi.fn(),
  releaseNumber: vi.fn(),
  findOwnedNumber: vi.fn(),
  ensureUsageTriggers: vi.fn(async () => true),
  refreshUsage: vi.fn(async (_o: string, opts: any) => opts?.account ?? null),
  renderLineVoice: vi.fn(async () => {}),
}));

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-org-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async () => ({ readItemsBatch: (await import("./__fixtures__/phone-org-db")).fakeBatch }));
vi.mock("#core/server/utils/twilio-master", () => ({
  isPhoneConfigured: () => tw.configured,
  searchNumbers: (...a: unknown[]) => tw.searchNumbers(...a),
  buyNumber: (...a: unknown[]) => tw.buyNumber(...a),
  getOrCreateSubAccount: (...a: unknown[]) => tw.getOrCreateSubAccount(...a),
  releaseNumber: (...a: unknown[]) => tw.releaseNumber(...a),
  findOwnedNumber: (...a: unknown[]) => tw.findOwnedNumber(...a),
  logTwilioFailure: (_w: string, e: any) => ({ code: typeof e?.code === "number" ? e.code : null, status: e?.status ?? null, reason: "provider" }),
}));
vi.mock("#core/server/utils/phone-account", () => ({
  PHONE_ACCOUNT_FIELDS: ["id", "organization", "twilio_subaccount_sid", "twilio_subaccount_status", "suspended_at", "monthly_limit_usd", "usage_month", "usage_usd", "blocked_month"],
  phoneEnvLimit: () => 15,
  refreshUsage: (...a: [string, any]) => tw.refreshUsage(...a),
  ensureUsageTriggers: (...a: unknown[]) => (tw.ensureUsageTriggers as any)(...a),
}));
vi.mock("#core/server/utils/phone-voice", () => ({ renderLineVoice: (...a: unknown[]) => (tw.renderLineVoice as any)(...a) }));
vi.mock("#core/server/utils/notification-events", () => ({ adminUserIds: async () => ["uAd", "uAd2"] }));

stubPhoneGlobals();
const R: Record<string, (e: any) => Promise<any>> = {};

beforeAll(async () => {
  const mods = {
    index: await import("#core/server/api/org/phone/index.get"),
    numbers: await import("#core/server/api/org/phone/numbers.get"),
    linePost: await import("#core/server/api/org/phone/line.post"),
    linePatch: await import("#core/server/api/org/phone/line.patch"),
    lineDelete: await import("#core/server/api/org/phone/line.delete"),
    entriesPost: await import("#core/server/api/org/phone/entries/index.post"),
    entryPatch: await import("#core/server/api/org/phone/entries/[id].patch"),
    entryDelete: await import("#core/server/api/org/phone/entries/[id].delete"),
    calls: await import("#core/server/api/org/phone/calls/index.get"),
    voicemails: await import("#core/server/api/org/phone/voicemails.get"),
    heard: await import("#core/server/api/org/phone/calls/[id]/heard.post"),
    recording: await import("#core/server/api/org/phone/calls/[id]/recording.get"),
  };
  for (const [k, m] of Object.entries(mods)) R[k] = m.default as any;
});

const fetchMock = vi.fn();
let clock = Date.now();
beforeEach(() => {
  // The search limiter keeps a window per community; each test starts a new minute.
  clock += 120_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  stubPhoneGlobals();
  reset();
  tw.configured = true;
  for (const f of [tw.searchNumbers, tw.buyNumber, tw.getOrCreateSubAccount, tw.releaseNumber, tw.findOwnedNumber, tw.ensureUsageTriggers, tw.refreshUsage, tw.renderLineVoice]) f.mockClear();
  tw.searchNumbers.mockResolvedValue([
    { number: "+15105550150", label: "(510) 555-0150", place: "Oakland, CA" },
    { number: "+18765550100", label: "(876) 555-0100", place: "Kingston" },
  ]);
  tw.buyNumber.mockImplementation(async (_o: string, i: any) => ({ sid: NUMBER_SID, phoneNumber: i.phoneNumber }));
  tw.getOrCreateSubAccount.mockResolvedValue({ accountSid: SUB_SID });
  tw.releaseNumber.mockResolvedValue(undefined);
  tw.findOwnedNumber.mockResolvedValue(null);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

// ---- helpers --------------------------------------------------------------------

const ev = (o: Record<string, any> = {}) => ({ query: {}, body: undefined, params: {}, headers: {}, ...o });
const as = (p: Persona) => void (world.who = p);
const fail = async (p: Promise<unknown>): Promise<any> => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected the route to refuse");
};
const org = () => world.db.hoa_organizations!.find((o) => o.id === ORG)!;
const line = () => world.db.phone_lines!.find((l) => l.organization === ORG);
const noLine = () => void (world.db.phone_lines = world.db.phone_lines!.filter((l) => l.organization !== ORG));

const digits = (s: string) => s.replace(/\D/g, "");
/** No member's number, SID or token anywhere in the JSON. */
function expectClean(value: unknown) {
  const json = JSON.stringify(value);
  const flat = digits(json);
  for (const p of Object.values(PHONES)) expect(flat).not.toContain(digits(p).slice(-7));
  for (const s of [SUB_SID, NUMBER_SID, REC_SID, SUB_TOKEN_SEALED, "main-token"]) expect(json).not.toContain(s);
  expect(json).not.toMatch(/\b(AC|PN|RE|UT)[0-9a-f]{32}\b/);
  expect(json).not.toMatch(/recording_sid|twilio_|call_sid/);
}

const adminCalls: Record<string, () => any> = {
  index: () => ev({ query: { orgId: ORG } }),
  numbers: () => ev({ query: { orgId: ORG, areaCode: "510" } }),
  linePost: () => ev({ body: { orgId: ORG, number: "+15105550150" } }),
  linePatch: () => ev({ body: { orgId: ORG, showOnSite: true } }),
  lineDelete: () => ev({ query: { orgId: ORG, confirm: LINE_NUMBER } }),
  entriesPost: () => ev({ body: { orgId: ORG, label: "the office", target: { kind: "voicemail" } } }),
  entryPatch: () => ev({ params: { id: "e1" }, body: { orgId: ORG, label: "the president" } }),
  entryDelete: () => ev({ params: { id: "e1" }, query: { orgId: ORG } }),
  calls: () => ev({ query: { orgId: ORG } }),
};
const memberCalls: Record<string, () => any> = {
  voicemails: () => ev({ query: { orgId: ORG } }),
  heard: () => ev({ params: { id: "c-admins" }, body: { orgId: ORG } }),
  recording: () => ev({ params: { id: "c-admins" }, query: { orgId: ORG } }),
};

// ---- Who may ask -------------------------------------------------------------------

describe("who may ask", () => {
  const notAdmins = [
    ["signed out", WHO.signedOut],
    ["an outsider", WHO.outsider],
    ["a plain member", WHO.member],
    ["a board member who is not an admin", WHO.board],
    ["a manager", WHO.manager],
    ["an inactive admin", WHO.inactiveAdmin],
  ] as const;

  for (const [name, who] of notAdmins) {
    it(`${name} gets the same 404 on every admin route, with or without the add-on`, async () => {
      for (const withAddon of [true, false]) {
        org().active_addons = withAddon ? { phone_line: true } : {};
        for (const [route, make] of Object.entries(adminCalls)) {
          as(who);
          const e = await fail(R[route]!(make()));
          expect([route, e.statusCode, e.statusMessage, e.data]).toEqual([route, 404, "Not found", undefined]);
        }
      }
    });
  }

  for (const [name, who] of [
    ["signed out", WHO.signedOut],
    ["an outsider", WHO.outsider],
    ["an inactive member", { userId: "uIa", member: "inactive" } as Persona],
  ] as const) {
    it(`${name} gets 404 on the routes any member may use`, async () => {
      for (const [route, make] of Object.entries(memberCalls)) {
        as(who);
        const e = await fail(R[route]!(make()));
        expect([route, e.statusCode, e.statusMessage, e.data]).toEqual([route, 404, "Not found", undefined]);
      }
    });
  }

  it("an admin without the add-on gets 402 only where §10.2 says", async () => {
    org().active_addons = {};
    for (const route of ["numbers", "linePost", "linePatch", "entriesPost", "entryPatch"]) {
      const e = await fail(R[route]!(adminCalls[route]!()));
      expect([route, e.statusCode, e.data]).toEqual([route, 402, { reason: "addon_required", addon: "phone_line" }]);
    }
    for (const route of ["index", "lineDelete", "entryDelete", "calls"]) await expect(R[route]!(adminCalls[route]!())).resolves.toBeTruthy();
  });
});

// ---- State --------------------------------------------------------------------------

describe("GET /", () => {
  it("answers the state, by key, with who and reach but no number", async () => {
    const s = await R.index!(adminCalls.index!());
    expect(s.addons).toEqual({ phone_line: true, phone_voice: false });
    expect(s.line).toMatchObject({ id: "L1", state: "active", number: LINE_NUMBER, numberLabel: "(510) 555-0142", releaseOn: null, showOnSite: true });
    expect(s.line.defaults.greeting).toBe("Thank you for calling Elm Court.");
    expect(s.entries.map((e: any) => [e.key, e.reach, e.who])).toEqual([
      [1, "ok", "Ana Ruiz"],
      [2, "ok", "Mo Member"],
    ]);
    expect(s.usage).toMatchObject({ percent: 0, blocked: false });
    expectClean(s);
  });

  it("shows the hold date only while suspended, and a release clears it", async () => {
    line()!.state = "suspended";
    world.db.phone_accounts![0]!.suspended_at = "2026-12-01T00:00:00.000Z";
    const held = await R.index!(adminCalls.index!());
    expect(held.line.releaseOn).toBe("2026-12-31T00:00:00.000Z");
    await R.lineDelete!(adminCalls.lineDelete!());
    expect(world.db.phone_accounts![0]!.suspended_at).toBeNull();
    const after = await R.index!(adminCalls.index!());
    expect(after.line).toMatchObject({ state: "released", number: null, releaseOn: null });
  });

  it("a choice for a member with no phone, or who has left, says why", async () => {
    world.db.phone_directory_entries!.push({ id: "e3", organization: ORG, line: "L1", menu_key: 3, label: "x", target_kind: "member", member: "mNoUser", active: true });
    world.db.hoa_members!.find((m) => m.id === "mMe")!.status = "inactive";
    const s = await R.index!(adminCalls.index!());
    expect(s.entries.map((e: any) => e.reach)).toEqual(["ok", "inactive", "no_phone"]);
    expectClean(s);
  });
});

// ---- Numbers --------------------------------------------------------------------------

describe("GET /numbers", () => {
  it("lists numbers we may buy", async () => {
    const r = await R.numbers!(adminCalls.numbers!());
    expect(r.numbers).toEqual([{ number: "+15105550150", label: "(510) 555-0150", place: "Oakland, CA" }]);
  });
  it("refuses a bad or blocked area code, an unset server, and the 21st search", async () => {
    for (const areaCode of ["51", "0105", "876", ""]) expect((await fail(R.numbers!(ev({ query: { orgId: ORG, areaCode } })))).data.reason).toBe("area_code");
    tw.configured = false;
    expect((await fail(R.numbers!(adminCalls.numbers!()))).data.reason).toBe("not_configured");
    tw.configured = true;
    let last: any;
    for (let i = 0; i < 25; i++) last = await R.numbers!(adminCalls.numbers!()).catch((e) => e);
    expect(last.statusCode).toBe(429);
  });
  it("a Twilio failure is 502 provider", async () => {
    tw.searchNumbers.mockRejectedValue({ code: 20003, status: 401 });
    const e = await fail(R.numbers!(ev({ query: { orgId: ORG, areaCode: "415" } })));
    expect([e.statusCode, e.data.reason]).toEqual([502, "provider"]);
  });
});

// ---- Buy ------------------------------------------------------------------------------

describe("POST /line", () => {
  const buy = (number = "+15105550150") => R.linePost!(ev({ body: { orgId: ORG, number } }));

  it("buys, makes the usage triggers and answers active", async () => {
    noLine();
    const s = await buy();
    expect(s.line).toMatchObject({ state: "active", number: "+15105550150" });
    expect(line()).toMatchObject({ state: "active", twilio_number_sid: NUMBER_SID, purchased_by: "uAd" });
    expect(tw.ensureUsageTriggers).toHaveBeenCalledWith(ORG);
    expectClean(s);
  });
  it("a Twilio failure removes a new row", async () => {
    noLine();
    tw.buyNumber.mockRejectedValue({ code: 20003 });
    expect((await fail(buy())).data.reason).toBe("provider");
    expect(line()).toBeUndefined();
  });
  it("a Twilio failure puts a reused row back to released", async () => {
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    tw.buyNumber.mockRejectedValue({ code: 21422 });
    const e = await fail(buy());
    expect([e.statusCode, e.data.reason]).toEqual([409, "number_taken"]);
    expect(line()).toMatchObject({ state: "released", phone_number: null });
  });
  it("21422 is number_taken; 21452 (no numbers in the area code) is not", async () => {
    noLine();
    tw.buyNumber.mockRejectedValue({ code: 21452 });
    expect((await fail(buy())).data.reason).toBe("provider");
    tw.buyNumber.mockRejectedValue({ code: 21422 });
    expect((await fail(buy())).data.reason).toBe("number_taken");
  });
  it("a second line is 409 has_line; a young pending is setting_up", async () => {
    expect((await fail(buy())).data.reason).toBe("has_line");
    Object.assign(line()!, { state: "pending", state_changed_at: new Date(Date.now()).toISOString() });
    expect((await fail(buy())).data.reason).toBe("setting_up");
    expect(tw.buyNumber).not.toHaveBeenCalled();
  });
  it("a stale pending is settled first: found means the line is ours, not found means start over", async () => {
    Object.assign(line()!, { state: "pending", state_changed_at: "2026-01-01T00:00:00.000Z", phone_number: "+15105550150" });
    tw.findOwnedNumber.mockResolvedValue({ sid: NUMBER_SID, phoneNumber: "+15105550150" });
    expect((await fail(buy())).data.reason).toBe("has_line");
    expect(line()!.state).toBe("active");

    Object.assign(line()!, { state: "pending", state_changed_at: "2026-01-01T00:00:00.000Z", phone_number: "+15105550150" });
    tw.findOwnedNumber.mockResolvedValue(null);
    const s = await buy("+15105550151");
    expect(s.line.state).toBe("active");
  });
  it("a number someone else holds is number_taken; a bad one is bad_number; an unset server is 503", async () => {
    noLine();
    world.uniqueOn = { collection: "phone_lines", field: "phone_number" };
    expect((await fail(buy())).data.reason).toBe("number_taken");
    world.uniqueOn = null;
    for (const n of ["+1510555", "+18765550100", "nope"]) expect((await fail(buy(n))).data.reason).toBe("bad_number");
    tw.configured = false;
    expect((await fail(buy())).data.reason).toBe("not_configured");
  });
  it("no answer to the purchase keeps the row for the sweep: the number may be ours", async () => {
    noLine();
    for (const e of [{ code: "ECONNABORTED" }, { status: 503 }]) {
      tw.buyNumber.mockRejectedValue(e);
      const f = await fail(buy());
      expect([f.statusCode, f.data.reason]).toEqual([502, "setup_unfinished"]);
      expect(line()).toMatchObject({ state: "pending", phone_number: "+15105550150" });
      noLine();
    }
  });
  it("a failure before the purchase puts the row back, whatever it was", async () => {
    noLine();
    tw.getOrCreateSubAccount.mockRejectedValue({ code: "ECONNABORTED" });
    expect((await fail(buy())).data.reason).toBe("provider");
    expect(line()).toBeUndefined();
    expect(tw.buyNumber).not.toHaveBeenCalled();
  });
  it("two purchases at once on a released line buy one number", async () => {
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    const done = await Promise.allSettled([buy("+15105550150"), buy("+15105550151")]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((done.find((d) => d.status === "rejected") as any).reason.data.reason).toBe("setting_up");
    expect(tw.buyNumber).toHaveBeenCalledTimes(1);
    expect(line()).toMatchObject({ state: "active", twilio_number_sid: NUMBER_SID });
  });
  it("a claim another server took during the wait buys nothing and leaves their row alone", async () => {
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    setTimeout(() => Object.assign(line()!, { twilio_number_sid: "claim-theirs", phone_number: "+15105550151" }), 5);
    expect((await fail(buy())).data.reason).toBe("setting_up");
    expect(tw.buyNumber).not.toHaveBeenCalled();
    expect(line()).toMatchObject({ state: "pending", twilio_number_sid: "claim-theirs", phone_number: "+15105550151" });
  });
  it("a row taken over while Twilio answered: the extra number goes back and their row is not touched", async () => {
    const theirs = { state: "active", twilio_number_sid: `PN${"7".repeat(32)}`, phone_number: "+15105550151" };
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    tw.ensureUsageTriggers.mockImplementationOnce(async () => {
      Object.assign(line()!, theirs);
      return true;
    });
    expect((await fail(buy())).data.reason).toBe("setting_up");
    expect(tw.releaseNumber).toHaveBeenCalledWith(ORG, NUMBER_SID);
    expect(line()).toMatchObject(theirs);
  });
  it("a refused purchase does not undo a row that is another purchase's by then", async () => {
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    tw.buyNumber.mockImplementationOnce(async () => {
      Object.assign(line()!, { state: "active", twilio_number_sid: "PNtheirs" });
      throw { status: 400, code: 21422 };
    });
    await fail(buy());
    expect(line()).toMatchObject({ state: "active", twilio_number_sid: "PNtheirs" });
  });
  it("a row the sweep finished with this very number is kept", async () => {
    Object.assign(line()!, { state: "released", phone_number: null, twilio_number_sid: null });
    tw.ensureUsageTriggers.mockImplementationOnce(async () => {
      Object.assign(line()!, { state: "active", twilio_number_sid: NUMBER_SID });
      return true;
    });
    await expect(buy()).resolves.toBeTruthy();
    expect(tw.releaseNumber).not.toHaveBeenCalled();
  });
  it("a failed final write leaves it pending and says so", async () => {
    noLine();
    // The claim has been written; fail the write that finishes the purchase.
    tw.ensureUsageTriggers.mockImplementationOnce(async () => {
      world.failWriteOn = "phone_lines";
      return true;
    });
    const e = await fail(buy());
    expect([e.statusCode, e.data.reason]).toEqual([500, "setup_unfinished"]);
    expect(line()!.state).toBe("pending");
  });
});

// ---- PATCH /line ------------------------------------------------------------------------

describe("PATCH /line", () => {
  const patch = (body: Record<string, unknown>) => R.linePatch!(ev({ body: { orgId: ORG, ...body } }));

  it("saves, renders the voice and answers the state", async () => {
    const s = await patch({ greeting: " Hi there ", quiet: { enabled: true, start: "21:00", end: "07:00" }, showOnSite: false });
    expect(s.line).toMatchObject({ greeting: "Hi there", showOnSite: false, quiet: { enabled: true, start: "21:00", end: "07:00" } });
    expect(tw.renderLineVoice).toHaveBeenCalledWith(ORG);
  });
  it("a failed render never fails the save", async () => {
    tw.renderLineVoice.mockRejectedValueOnce(new Error("elevenlabs down"));
    await expect(patch({ greeting: "Hello" })).resolves.toBeTruthy();
  });
  it("refuses what §10.3 lists", async () => {
    const reason = async (b: Record<string, unknown>) => (await fail(patch(b))).data.reason;
    expect(await reason({ greeting: "x".repeat(301) })).toBe("greeting");
    expect(await reason({ afterHours: "x".repeat(301) })).toBe("after_hours");
    expect(await reason({ quiet: { enabled: true, start: "21:00" } })).toBe("quiet_hours");
    expect(await reason({ quiet: { enabled: true, start: "08:00", end: "08:00" } })).toBe("quiet_hours");
    expect(await reason({ voice: "robot" })).toBe("voice");
  });
  it("a custom voice needs phone_voice too", async () => {
    const e = await fail(patch({ voice: "us-woman" }));
    expect([e.statusCode, e.data]).toEqual([402, { reason: "addon_required", addon: "phone_voice" }]);
    org().active_addons = { phone_line: true, phone_voice: true };
    expect((await patch({ voice: "us-woman" })).line.voice.choice).toBe("us-woman");
    expect((await patch({ voice: "standard" })).line.voice.choice).toBe("standard");
  });
  it("no number yet is 409 no_line", async () => {
    noLine();
    expect((await fail(patch({ greeting: "Hi" }))).data.reason).toBe("no_line");
  });
});

// ---- Release ----------------------------------------------------------------------------

describe("DELETE /line", () => {
  const release = (confirm: unknown) => R.lineDelete!(ev({ query: { orgId: ORG, confirm } }));

  it("needs the exact number", async () => {
    for (const c of ["", "5105550142", "+15105550199"]) expect((await fail(release(c))).data.reason).toBe("confirm");
    expect(tw.releaseNumber).not.toHaveBeenCalled();
  });
  it("releases at Twilio first, then keeps the choices and clears the link and number", async () => {
    const s = await release(LINE_NUMBER);
    expect(tw.releaseNumber).toHaveBeenCalledWith(ORG, NUMBER_SID);
    expect(line()).toMatchObject({ state: "released", phone_number: null, twilio_number_sid: null, show_on_site: false });
    expect(s.line.state).toBe("released");
    expect(s.entries).toHaveLength(2);
  });
  it("a Twilio failure changes nothing", async () => {
    tw.releaseNumber.mockRejectedValue({ code: 20003 });
    const e = await fail(release(LINE_NUMBER));
    expect([e.statusCode, e.data.reason]).toEqual([502, "provider"]);
    expect(world.writes).toEqual([]);
    expect(line()).toMatchObject({ state: "active", phone_number: LINE_NUMBER });
  });
  it("works with the add-on off (an admin may give a held number back)", async () => {
    org().active_addons = {};
    await expect(release(LINE_NUMBER)).resolves.toBeTruthy();
  });
});

// ---- Entries ----------------------------------------------------------------------------

describe("choices", () => {
  const add = (body: Record<string, unknown>) => R.entriesPost!(ev({ body: { orgId: ORG, label: "the office", target: { kind: "voicemail" }, ...body } }));
  const edit = (id: string, body: Record<string, unknown>) => R.entryPatch!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
  const keys = () => world.db.phone_directory_entries!.filter((e) => e.organization === ORG).map((e) => [e.id, e.menu_key]);

  it("takes the lowest free key, and answers the list", async () => {
    const r = await add({});
    expect(r.entries.map((e: any) => e.key)).toEqual([1, 2, 3]);
    expect(tw.renderLineVoice).toHaveBeenCalled();
    expectClean(r);
  });
  it("a used key on POST moves the old choice to the lowest free one", async () => {
    await add({ key: 1 });
    const mine = world.db.phone_directory_entries!.filter((e) => e.organization === ORG);
    expect(mine.find((e) => e.id === "e1")!.menu_key).toBe(3);
    expect(mine.filter((e) => e.menu_key === 1)).toHaveLength(1);
  });
  it("a used key on PATCH swaps the two", async () => {
    await edit("e2", { key: 1 });
    expect(keys()).toEqual([["e1", 2], ["e2", 1]]);
  });
  it("a tenth choice is 409 menu_full", async () => {
    for (let k = 3; k <= 9; k++) world.db.phone_directory_entries!.push({ id: `x${k}`, organization: ORG, line: "L1", menu_key: k, label: "x", target_kind: "voicemail", active: true });
    expect((await fail(add({}))).data.reason).toBe("menu_full");
    expect((await fail(add({ key: 4 }))).data.reason).toBe("menu_full");
  });
  it("refuses each bad target, label and key", async () => {
    const reason = async (b: Record<string, unknown>) => (await fail(add(b))).data.reason;
    expect(await reason({ label: "" })).toBe("label");
    expect(await reason({ label: "x".repeat(41) })).toBe("label");
    expect(await reason({ key: 10 })).toBe("key");
    expect(await reason({ key: 0 })).toBe("key");
    expect(await reason({ target: null })).toBe("target");
    expect(await reason({ target: { kind: "robot" } })).toBe("target");
    expect(await reason({ target: { kind: "board_seat", title: "director" } })).toBe("target");
    expect(await reason({ target: { kind: "member", memberId: "nobody" } })).toBe("target");
    expect(await reason({ target: { kind: "member", memberId: "mOut" } })).toBe("target"); // another community's member
    expect(await reason({ target: { kind: "number", number: "123" } })).toBe("number");
    expect(await reason({ target: { kind: "number", number: "(876) 555-0100" } })).toBe("number");
    expect(await reason({ target: { kind: "number", number: LINE_NUMBER } })).toBe("own_number");
  });
  it("stores a seat, a member and a number as the kind says, and clears the old kind on change", async () => {
    await add({ target: { kind: "number", number: "(510) 555-0166" } });
    expect(world.db.phone_directory_entries!.at(-1)).toMatchObject({ target_kind: "number", number: "+15105550166", member: null, board_title: null, active: true });
    await edit("e1", { target: { kind: "member", memberId: "mBd" } });
    expect(world.db.phone_directory_entries!.find((e) => e.id === "e1")).toMatchObject({ target_kind: "member", member: "mBd", board_title: null, number: null });
    await edit("e2", { target: { kind: "board_seat", title: "treasurer" }, active: false });
    expect(world.db.phone_directory_entries!.find((e) => e.id === "e2")).toMatchObject({ target_kind: "board_seat", board_title: "treasurer", member: null, active: false });
  });
  it("another community's choice is 404 to PATCH and DELETE", async () => {
    expect((await fail(edit("e-other", { label: "x" }))).statusCode).toBe(404);
    expect((await fail(R.entryDelete!(ev({ params: { id: "e-other" }, query: { orgId: ORG } })))).statusCode).toBe(404);
    expect(world.db.phone_directory_entries!.some((e) => e.id === "e-other")).toBe(true);
  });
  it("deletes one of ours", async () => {
    const r = await R.entryDelete!(ev({ params: { id: "e1" }, query: { orgId: ORG } }));
    expect(r.entries.map((e: any) => e.id)).toEqual(["e2"]);
  });
  it("without a number it is 409 no_line", async () => {
    noLine();
    expect((await fail(add({}))).data.reason).toBe("no_line");
  });
});

// ---- Calls and who hears them --------------------------------------------------------------

describe("calls", () => {
  const list = (query: Record<string, unknown> = {}) => R.calls!(ev({ query: { orgId: ORG, ...query } }));
  const row = (r: any, id: string) => r.calls.find((c: any) => c.id === id);

  it("an admin sees another person's voicemail as a row with no message", async () => {
    const r = await list();
    expect(r.calls.map((c: any) => c.id)).toEqual(["c-seat", "c-admins", "c-missed", "c-answered", "c-person"]);
    expect(row(r, "c-seat")).toMatchObject({ outcome: "voicemail", from: "(510) 555-0111", label: "the board president", voicemail: { duration: 42, forName: "Ana Ruiz", message: null } });
    expect(row(r, "c-person").voicemail).toMatchObject({ forName: "Mo Member", message: null });
    expect(row(r, "c-admins").voicemail).toMatchObject({ forName: null, message: { transcript: "Hello office.", status: "completed" } });
    expect(row(r, "c-missed")).toMatchObject({ from: "Unknown caller", voicemail: null });
    expect(row(r, "c-answered")).toMatchObject({ duration: 240 });
    expectClean(r);
  });
  it("pages by 50 and filters to voicemail", async () => {
    expect((await list({ show: "voicemail" })).calls.map((c: any) => c.id)).toEqual(["c-seat", "c-admins", "c-person"]);
    for (let i = 0; i < 52; i++) world.db.phone_calls!.push({ id: `bulk${i}`, organization: ORG, outcome: "missed", date_created: `2026-11-01T00:${String(i).padStart(2, "0")}:00Z` });
    const p1 = await list();
    expect([p1.calls.length, p1.more]).toEqual([50, true]);
    const p2 = await list({ page: 2 });
    expect([p2.calls.length, p2.more]).toEqual([7, false]);
  });
  it("another community's calls never show", async () => {
    expect(JSON.stringify(await list())).not.toContain("c-foreign");
  });

  it("recording and heard are 404 to an admin outside the audience, and work for the person", async () => {
    const heard = (id: string) => R.heard!(ev({ params: { id }, body: { orgId: ORG } }));
    const audio = (id: string) => R.recording!(ev({ params: { id }, query: { orgId: ORG } }));
    fetchMock.mockImplementation(async () => new Response("mp3", { status: 200, headers: { "content-type": "audio/mpeg" } }));

    as(WHO.admin);
    expect((await fail(heard("c-seat"))).statusCode).toBe(404);
    expect((await fail(audio("c-seat"))).statusCode).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();

    as(WHO.ana);
    const first = await heard("c-seat");
    expect(first.heardAt).toBeTruthy();
    expect((await heard("c-seat")).heardAt).toBe(first.heardAt);
    expect(world.writes.filter((w) => w.collection === "phone_calls")).toHaveLength(1);
    await expect(audio("c-seat")).resolves.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // The admin audience: any admin; a plain member is out.
    as(WHO.admin2);
    await expect(heard("c-admins")).resolves.toBeTruthy();
    as(WHO.member);
    expect((await fail(heard("c-admins"))).statusCode).toBe(404);
    expect((await fail(heard("c-missed"))).statusCode).toBe(404); // not a voicemail
    expect((await fail(heard("c-foreign"))).statusCode).toBe(404); // another community's
  });
  it("a past seat holder loses access and the new one has it", async () => {
    world.db.hoa_board_members![0]!.term_end = "2020-12-31";
    world.db.hoa_board_members!.push({ id: "t3", hoa_member: "mNew", title: "president", status: "published", term_start: "2021-01-01", term_end: null });
    fetchMock.mockImplementation(async () => new Response("mp3"));
    const heard = () => R.heard!(ev({ params: { id: "c-seat" }, body: { orgId: ORG } }));
    as(WHO.ana);
    expect((await fail(heard())).statusCode).toBe(404);
    as(WHO.newPres);
    await expect(heard()).resolves.toBeTruthy();
    const mine = await R.voicemails!(ev({ query: { orgId: ORG } }));
    expect(mine.calls.map((c: any) => c.id)).toEqual(["c-seat"]);
  });
  it("a vacant seat, or a holder who has left, falls back to the admins", async () => {
    world.db.hoa_members!.find((m) => m.id === "mAna")!.status = "inactive";
    as(WHO.admin);
    const r = await list();
    expect(row(r, "c-seat").voicemail).toMatchObject({ forName: null, message: { transcript: "Please call about the gate." } });
  });

  it("voicemails: each person gets only what they may hear", async () => {
    const ids = async (p: Persona) => {
      as(p);
      const r = await R.voicemails!(ev({ query: { orgId: ORG } }));
      expectClean(r);
      return r.calls.map((c: any) => c.id);
    };
    expect(await ids(WHO.admin)).toEqual(["c-admins"]);
    expect(await ids(WHO.ana)).toEqual(["c-seat"]);
    expect(await ids(WHO.member)).toEqual(["c-person"]);
    expect(await ids(WHO.board)).toEqual([]);
    const mine = (await R.voicemails!(ev({ query: { orgId: ORG } }))).calls;
    expect(mine).toEqual([]);
    as(WHO.member);
    expect((await R.voicemails!(ev({ query: { orgId: ORG } }))).calls[0].voicemail.message).toEqual({ transcript: null, status: "failed" }); // over an hour old: no transcript is coming
    world.db.phone_calls!.find((c) => c.id === "c-person")!.date_created = new Date(Date.now()).toISOString(); // this file moves the clock
    expect((await R.voicemails!(ev({ query: { orgId: ORG } }))).calls[0].voicemail.message).toEqual({ transcript: null, status: "pending" });
  });
});

// ---- The recording -------------------------------------------------------------------------

describe("GET /calls/:id/recording", () => {
  const audio = (headers: Record<string, string> = {}) => {
    const e: any = ev({ params: { id: "c-seat" }, query: { orgId: ORG, sid: "RE" + "9".repeat(32), account: "AC" + "9".repeat(32) }, headers });
    return R.recording!(e).then((r) => ({ r, e }));
  };

  it("builds the address from the stored ids alone, signs with the platform, and passes Range through", async () => {
    as(WHO.ana);
    fetchMock.mockImplementation(async () => new Response("part", { status: 206, headers: { "content-range": "bytes 0-3/10", "content-length": "4", "content-type": "audio/wav" } }));
    const { r, e } = await audio({ range: "bytes=0-3" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SUB_SID}/Recordings/${REC_SID}.mp3`);
    expect(init.headers.Range).toBe("bytes=0-3");
    expect(init.headers.Authorization).toMatch(/^Basic /);
    expect(r).toBeTruthy();
    expect(e.out).toMatchObject({ "content-type": "audio/mpeg", "cache-control": "private, no-store", "content-range": "bytes 0-3/10" });
    expect(e.status).toBe(206);
  });
  it("drops a Range it does not understand", async () => {
    as(WHO.ana);
    fetchMock.mockImplementation(async () => new Response("all"));
    await audio({ range: "items=1-2; evil" });
    expect(fetchMock.mock.calls[0]![1].headers.Range).toBeUndefined();
  });
  it("refuses stored ids that do not look like Twilio's, without calling out", async () => {
    as(WHO.ana);
    world.db.phone_calls!.find((c) => c.id === "c-seat")!.recording_sid = "../../Accounts/other";
    expect((await fail(audio())).statusCode).toBe(404);
    world.db.phone_calls!.find((c) => c.id === "c-seat")!.recording_sid = REC_SID;
    world.db.phone_accounts![0]!.twilio_subaccount_sid = "AC1/../x";
    expect((await fail(audio())).statusCode).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("Twilio failing is 502 provider; Twilio saying 404 is 404", async () => {
    as(WHO.ana);
    fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
    const e = await fail(audio());
    expect([e.statusCode, e.data.reason]).toEqual([502, "provider"]);
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect((await fail(audio())).statusCode).toBe(404);
    fetchMock.mockRejectedValue(new Error("network"));
    expect((await fail(audio())).statusCode).toBe(502);
  });
});
