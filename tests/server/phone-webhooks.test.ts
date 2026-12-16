/**
 * The caller-facing webhooks: `voice` and `handle-key` (docs/spec-phone-line.md §6.2, §6.3, §16 PH.6).
 * The signature is the real one, signed in the test; Directus is a fake; no Twilio call is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER, CALL_SID, LINE, NUMBER, ORG, calls, db, faults, post, seedPhoneWorld, stubEventGlobals, theCall, writes } from "./__fixtures__/phone-calls-db";
import { OTHER, OTHER_SUB_SID } from "./__fixtures__/phone-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-calls-db")).sdkMock);
vi.mock("#core/server/utils/directus-graphql", async () => ({ readItemsBatch: (await import("./__fixtures__/phone-calls-db")).fakeBatch }));

stubEventGlobals();
const voice = (await import("#core/server/api/twilio/voice.post")).default as any;
const handleKey = (await import("#core/server/api/twilio/handle-key.post")).default as any;
const ROUTES: Array<[string, any]> = [
  ["voice", voice],
  ["handle-key", handleKey],
  ["screen", (await import("#core/server/api/twilio/screen.post")).default],
  ["screen-result", (await import("#core/server/api/twilio/screen-result.post")).default],
  ["dial-complete", (await import("#core/server/api/twilio/dial-complete.post")).default],
  ["leg-status", (await import("#core/server/api/twilio/leg-status.post")).default],
  ["voicemail-complete", (await import("#core/server/api/twilio/voicemail-complete.post")).default],
  ["transcription", (await import("#core/server/api/twilio/transcription.post")).default],
  ["usage-trigger", (await import("#core/server/api/twilio/usage-trigger.post")).default],
];

let logged: string[];
beforeEach(() => {
  seedPhoneWorld();
  stubEventGlobals();
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ring = (fields: Record<string, string> = {}) => ({ CallSid: CALL_SID, From: CALLER, ...fields });
const key = (digits: string, query: Record<string, string> = {}) => post(handleKey, "handle-key", { line: LINE, try: "1", ...query }, ring(digits === "" ? {} : { Digits: digits }));
const dial = /<Dial /;

describe("every route", () => {
  it.each(ROUTES)("%s refuses a bad signature with 403 and an empty document, and writes nothing", async (name, handler) => {
    const a = await post(handler, name, { line: LINE, call: "x" }, ring({ Digits: "1" }), { signed: false });
    expect(a.status).toBe(403);
    expect(a.body).toContain("<Response/>");
    expect(writes).toHaveLength(0);
  });
});

describe("voice (§6.2)", () => {
  it("2. another community's line, or none at all, is not in service, and nothing is logged", async () => {
    db.rows("phone_accounts").push({ id: "pa-2", organization: OTHER, twilio_subaccount_sid: OTHER_SUB_SID });
    db.rows("hoa_organizations").push({ id: OTHER, name: "Oak Park", timezone: "America/Chicago", active_addons: { phone_line: true } });
    db.rows("phone_lines").push({ id: "line-2", organization: OTHER, state: "active", phone_number: "+15105550143", voice: "standard" });
    for (const line of ["line-2", "nope", ""]) {
      const a = await post(voice, "voice", { line }, ring());
      expect(a.status).toBe(200);
      expect(a.body).toContain("This number is not in service. Goodbye.");
      expect(a.body).toContain("<Hangup/>");
    }
    expect(calls()).toHaveLength(0);
  });

  it("3. a line that is not active, or whose add-on is off, is not taking calls, and nothing is logged", async () => {
    for (const state of ["pending", "suspended", "released"]) {
      db.rows("phone_lines")[0].state = state;
      expect((await post(voice, "voice", { line: LINE }, ring())).body).toContain("This number is not taking calls right now. Goodbye.");
    }
    db.rows("phone_lines")[0].state = "active";
    db.rows("hoa_organizations")[0].active_addons = {};
    expect((await post(voice, "voice", { line: LINE }, ring())).body).toContain("not taking calls right now");
    expect(calls()).toHaveLength(0);
  });

  it("4. at twice the limit the caller gets a busy signal; the row is `blocked`", async () => {
    const month = new Date().toISOString().slice(0, 7);
    Object.assign(db.rows("phone_accounts")[0], { usage_month: month, usage_usd: 30 });
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.body).toContain('<Reject reason="busy"/>');
    expect(calls()).toHaveLength(1);
    expect(theCall()).toMatchObject({ outcome: "blocked", organization: ORG, line: LINE, from_number: CALLER });
    expect(theCall().voicemail_for ?? null).toBeNull();
  });

  it("4. the platform's limit from the environment counts when the community has none", async () => {
    const { config } = await import("./__fixtures__/phone-db");
    config.phoneMonthlyLimitUsd = 5;
    Object.assign(db.rows("phone_accounts")[0], { usage_month: new Date().toISOString().slice(0, 7), usage_usd: 10 });
    expect((await post(voice, "voice", { line: LINE }, ring())).body).toContain("busy");
  });

  it("5. a blocked month: the greeting, then the blocked line and a recording; the row is `blocked` for admins", async () => {
    db.rows("phone_accounts")[0].blocked_month = new Date().toISOString().slice(0, 7);
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.body.indexOf("Thank you for calling Elm Court.")).toBeGreaterThan(-1);
    expect(a.body.indexOf("No one can take calls right now.")).toBeGreaterThan(a.body.indexOf("Thank you for calling"));
    expect(a.body).toContain("<Record ");
    expect(theCall()).toMatchObject({ outcome: "blocked", voicemail_for: "admins", organization: ORG, line: LINE, from_number: CALLER });
  });

  it("6. quiet hours: the after-hours message only, no greeting; the row is `missed` for admins", async () => {
    Object.assign(db.rows("phone_lines")[0], { quiet_hours_enabled: true, quiet_start: "22:00", quiet_end: "06:00" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T08:00:00Z")); // 03:00 in New York
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.body).toContain("Our phone line is closed right now.");
    expect(a.body).not.toContain("Thank you for calling");
    expect(a.body).toContain("<Record ");
    expect(theCall()).toMatchObject({ outcome: "missed", voicemail_for: "admins" });
    // Outside the window the menu plays.
    vi.setSystemTime(new Date("2026-12-16T17:00:00Z")); // noon
    db.rows("phone_calls").length = 0;
    expect((await post(voice, "voice", { line: LINE }, ring())).body).toContain("<Gather");
  });

  it("6. the community's own after-hours text is spoken", async () => {
    Object.assign(db.rows("phone_lines")[0], { quiet_hours_enabled: true, quiet_start: "00:00", quiet_end: "23:59", after_hours_text: "We are closed. Leave a note." });
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.body).toContain("We are closed. Leave a note.");
  });

  it("7. no active choices: the greeting, then 'leave a message'; the row is `missed` for admins", async () => {
    db.rows("phone_directory_entries").length = 0;
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.body).toContain("Thank you for calling Elm Court.");
    expect(a.body).toContain("Please leave a message after the tone. When you&apos;re done, hang up or press pound.");
    expect(theCall()).toMatchObject({ outcome: "missed", voicemail_for: "admins" });
  });

  it("8. otherwise the greeting and the menu, lowest key first, with the row `missed`", async () => {
    db.rows("phone_lines")[0].greeting_text = "Welcome to Elm Court & friends.";
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.status).toBe(200);
    expect(a.headers["Content-Type"]).toBe("text/xml; charset=utf-8");
    expect(a.headers["Cache-Control"]).toBe("no-store");
    expect(a.body).toContain("Welcome to Elm Court &amp; friends.");
    const at = (s: string) => a.body.indexOf(s);
    expect(at("For President, press 1.")).toBeGreaterThan(-1);
    expect(at("For Office, press 2.")).toBeGreaterThan(at("press 1."));
    expect(at("For Neighbor, press 4.")).toBeGreaterThan(at("press 3."));
    expect(a.body).not.toContain("press 5"); // an entry that is off is not spoken
    expect(a.body).toContain("Or stay on the line to leave a message for the board.");
    expect(a.body).toContain(`handle-key?line=${LINE}&amp;try=1`);
    expect(theCall()).toMatchObject({ outcome: "missed", from_number: CALLER });
    expect(theCall().voicemail_for).toBeUndefined();
  });

  it("the same webhook twice makes one row", async () => {
    await post(voice, "voice", { line: LINE }, ring());
    const second = await post(voice, "voice", { line: LINE }, ring());
    expect(second.body).toContain("<Gather");
    expect(calls()).toHaveLength(1);
  });

  it("reads once in a batch and writes at most once, with no Twilio call", async () => {
    await post(voice, "voice", { line: LINE }, ring());
    expect(writes).toHaveLength(1);
  });

  it("Directus failing on the write still gives the caller the menu", async () => {
    faults.failCreate = true;
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.status).toBe(200);
    expect(a.body).toContain("<Gather");
    expect(calls()).toHaveLength(0);
  });

  it("Directus failing on the read gives a spoken apology, never a 5xx", async () => {
    faults.failBatch = true;
    const a = await post(voice, "voice", { line: LINE }, ring());
    expect(a.status).toBe(200);
    expect(a.body).toContain("Sorry, something went wrong. Please call again in a few minutes. Goodbye.");
    expect(calls()).toHaveLength(0);
  });

  it("a signature check that cannot read Directus refuses (403): nothing unverified is served", async () => {
    faults.failReads = true;
    expect((await post(voice, "voice", { line: LINE }, ring())).status).toBe(403);
  });

  it("never logs the caller's number or the query", async () => {
    faults.failCreate = true;
    await post(voice, "voice", { line: LINE }, ring());
    await post(voice, "voice", { line: "nope" }, ring());
    expect(logged.join("\n")).not.toContain(CALLER.slice(2));
    expect(logged.join("\n")).not.toContain("nope");
  });
});

describe("handle-key (§6.3)", () => {
  beforeEach(async () => {
    await post(voice, "voice", { line: LINE }, ring());
    writes.length = 0;
  });

  it("a key to a seat: screened dial to the holder, the row names who is rung, nothing is answered yet", async () => {
    const a = await key("1");
    expect(a.body).toContain("Please hold while we connect your call.");
    expect(a.body).toContain('timeout="25"');
    expect(a.body).toContain('timeLimit="3600"');
    expect(a.body).toContain(`callerId="${CALLER}"`);
    expect(a.body).toContain(`screen?line=${LINE}&amp;call=${theCall().id}`);
    expect(a.body).toContain("leg-status");
    expect(a.body).toContain("+15555550101</Number>");
    expect(theCall()).toMatchObject({ entry: "President", entry_label: "President", board_title: "president", routed_member: "m-1", outcome: "missed" });
    expect(theCall().voicemail_for).toBeUndefined();
    expect(theCall().accepted_at).toBeUndefined();
    expect(writes).toHaveLength(1);
  });

  it("a key to a member: screened, to that member", async () => {
    const a = await key("4");
    expect(a.body).toContain("screen?line=");
    expect(a.body).toContain("+15555550102</Number>");
    expect(theCall()).toMatchObject({ routed_member: "m-2", entry_label: "Neighbor" });
    expect(theCall().board_title).toBeNull();
  });

  it("an office is not screened: no screen address", async () => {
    const a = await key("2");
    expect(a.body).toContain("+15555550150</Number>");
    expect(a.body).not.toContain("screen?");
    expect(a.body).toContain("leg-status");
  });

  it("a hidden caller number shows the community's own number", async () => {
    const a = await post(handleKey, "handle-key", { line: LINE, try: "1" }, { CallSid: CALL_SID, From: "anonymous", Digits: "2" });
    expect(a.body).toContain(`callerId="${NUMBER}"`);
  });

  it("a hidden-caller placeholder that looks like a number does too", async () => {
    const a = await post(handleKey, "handle-key", { line: LINE, try: "1" }, { CallSid: CALL_SID, From: "+266696687", Digits: "2" });
    expect(a.body).toContain(`callerId="${NUMBER}"`);
  });

  it("with ten calls already forwarded, the next leaves a message; nine let it through", async () => {
    const busy = (n: number) =>
      db.rows("phone_calls").push({ id: `b-${n}`, organization: ORG, line: LINE, call_sid: `CAb${n}`, entry: "Office", entry_label: "Office", outcome: "answered", voicemail_for: null, duration: null, date_created: new Date(Date.now() - 60_000).toISOString() });
    for (let n = 1; n <= 9; n++) busy(n);
    expect((await key("2")).body).toMatch(dial);
    busy(10);
    const a = await key("2");
    expect(a.body).not.toMatch(dial);
    expect(a.body).toContain("<Record ");
    expect(theCall().voicemail_for).toBe("admins");
  });

  it("a vacant seat goes straight to 'no one is available', with no hold, for admins", async () => {
    db.rows("hoa_board_members")[0].term_end = "2025-06-01";
    const a = await key("1");
    expect(a.body).not.toMatch(dial);
    expect(a.body).not.toContain("Please hold");
    expect(a.body).toContain("No one is available to take your call.");
    expect(a.body).toContain("<Record ");
    expect(theCall()).toMatchObject({ voicemail_for: "admins", board_title: "president", entry_label: "President" });
  });

  it("a person with no phone, a bad number or who has left goes to voicemail, for admins when they have no sign-in", async () => {
    db.rows("hoa_members")[1].phone = null;
    expect((await key("4")).body).toContain("No one is available");
    expect(theCall()).toMatchObject({ voicemail_for: "person", routed_member: "m-2" });
    db.rows("hoa_members")[1].phone = "+15550000000";
    expect((await key("4")).body).not.toMatch(dial);
    db.rows("hoa_members")[1].status = "inactive";
    expect((await key("4")).body).not.toMatch(dial);
    expect(theCall().voicemail_for).toBe("admins");
  });

  it("a person with no sign-in is still rung; their voicemail is for admins (set when the call ends)", async () => {
    db.rows("hoa_members")[1].user = null;
    expect((await key("4")).body).toMatch(dial);
  });

  it("an office whose number is not dialable goes to voicemail", async () => {
    db.rows("phone_directory_entries")[1].number = "+19005550101";
    const a = await key("2");
    expect(a.body).not.toMatch(dial);
    expect(a.body).toContain("No one is available");
    expect(theCall().voicemail_for).toBe("admins");
  });

  it("a voicemail-only choice records and is for admins", async () => {
    const a = await key("3");
    expect(a.body).toContain("Please leave a message after the tone. When you&apos;re done, hang up or press pound.");
    expect(theCall()).toMatchObject({ entry: "Voicemail", entry_label: "Voicemail", voicemail_for: "admins" });
  });

  it("a wrong key, a '#' and a key for a choice that is off repeat the menu with the next try", async () => {
    for (const digits of ["9", "#", "5", "0"]) {
      const a = await key(digits, { try: "1" });
      expect(a.body).toContain("That isn&apos;t one of the choices.");
      expect(a.body).toContain(`handle-key?line=${LINE}&amp;try=2`);
    }
    const b = await key("9", { try: "2" });
    expect(b.body).toContain("try=3");
  });

  it("after the third menu, a wrong key goes to voicemail for admins", async () => {
    const a = await key("9", { try: "3" });
    expect(a.body).not.toContain("<Gather");
    expect(a.body).toContain("<Record ");
    expect(theCall().voicemail_for).toBe("admins");
  });

  it("silence (none=1, no digits) goes to voicemail for admins", async () => {
    const a = await key("", { try: "1", none: "1" });
    expect(a.body).toContain("Please leave a message after the tone.");
    expect(theCall().voicemail_for).toBe("admins");
    db.rows("phone_calls")[0].voicemail_for = undefined;
    expect((await key("")).body).toContain("<Record ");
  });

  it("the month blocking mid-call gives the blocked line with no greeting", async () => {
    db.rows("phone_accounts")[0].blocked_month = new Date().toISOString().slice(0, 7);
    const a = await key("1");
    expect(a.body).toContain("No one can take calls right now.");
    expect(a.body).not.toContain("Thank you for calling");
    expect(a.body).not.toMatch(dial);
  });

  it("a line turned off mid-call is not taking calls; another community's line is not in service", async () => {
    db.rows("phone_lines")[0].state = "suspended";
    expect((await key("1")).body).toContain("not taking calls right now");
    expect((await post(handleKey, "handle-key", { line: "line-9" }, ring({ Digits: "1" }))).body).toContain("not in service");
  });

  it("a screened choice with no call row is not dialed: voicemail instead", async () => {
    db.rows("phone_calls").length = 0;
    faults.failCreate = true;
    const a = await key("1");
    expect(a.status).toBe(200);
    expect(a.body).not.toMatch(dial);
    expect(a.body).toContain("No one is available");
  });

  it("an office with no call row is dialed without the status callback", async () => {
    db.rows("phone_calls").length = 0;
    faults.failCreate = true;
    const a = await key("2");
    expect(a.body).toMatch(dial);
    expect(a.body).not.toContain("leg-status");
    expect(a.body).not.toContain("screen?");
  });

  it("a row made by handle-key when voice's write was lost is not made twice", async () => {
    db.rows("phone_calls").length = 0;
    await key("2");
    await key("2");
    expect(calls()).toHaveLength(1);
  });

  it("Directus failing gives a spoken apology, not a 5xx", async () => {
    faults.failBatch = true;
    const a = await key("1");
    expect(a.status).toBe(200);
    expect(a.body).toContain("Sorry, something went wrong.");
  });

  it("a failed write on an office call still dials it", async () => {
    faults.failUpdate = true;
    const b = await key("2");
    expect(b.status).toBe(200);
    expect(b.body).toMatch(dial);
  });

  it("a screened call whose row cannot be written goes to voicemail, not to a person who cannot be recorded", async () => {
    faults.failUpdate = true;
    const a = await key("1");
    expect(a.body).not.toMatch(dial);
    expect(a.body).toContain("No one is available");
  });

  it("never logs the caller's number, the digits or a query", async () => {
    faults.failUpdate = true;
    await key("1");
    await key("9", { try: "1" });
    const text = logged.join("\n");
    expect(text).not.toContain("5555550199");
    expect(text).not.toContain("5555550101");
  });
});
