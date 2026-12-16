/**
 * The phone line's sweep (docs/spec-phone-line.md §11.5, §16 "PH.9"). Twilio is
 * a recorder, Directus is the in-memory fake in __fixtures__/phone-db.ts, and
 * nothing here calls a real service. Phone numbers are 555-01xx.
 *
 * The fake understands only flat `_eq` and `_and` filters, so these tests also
 * show that the sweep re-checks every rule in code instead of trusting a query.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, SUB_SID, OTHER_SUB_SID, NUMBER_SID, db, events, seedOrg, stubPhoneGlobals, twilio } from "./__fixtures__/phone-db";

const OTHER_NUMBER_SID = `PN${"e".repeat(32)}`;
const NOW = new Date("2026-12-16T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const DAY = 86_400_000;
const MIN = 60_000;

const h = vi.hoisted(() => ({ beforeBatch: null as null | ((specs: Record<string, any>) => void) }));

vi.mock("@directus/sdk", async () => {
  const f = await import("./__fixtures__/phone-db");
  return { ...f.sdkMock, deleteItem: (collection: string, id: string) => ({ op: "deleteItem", collection, id }) };
});
vi.mock("twilio", async () => (await import("./__fixtures__/phone-db")).twilioModule());
vi.mock("#core/server/utils/directus-graphql", async () => ({
  readItemsBatch: async (specs: Record<string, any>) => {
    h.beforeBatch?.(specs);
    return (await import("./__fixtures__/phone-db")).fakeBatch(specs);
  },
}));
const renderLineVoice = vi.fn(async (_org: string) => {});
vi.mock("#core/server/utils/phone-voice", () => ({ renderLineVoice: (o: string) => renderLineVoice(o), speak: vi.fn() }));
const cleanPromptFiles = vi.fn(async (_o: unknown) => 0);
vi.mock("#core/server/utils/phone-media", () => ({ cleanPromptFiles: (o: unknown) => cleanPromptFiles(o) }));
const delivered: string[] = [];
const deliverVoicemail = vi.fn(async (id: string) => {
  delivered.push(id);
  const row = db.rows("phone_calls").find((c) => c.id === id);
  if (row) row.notified_at = NOW.toISOString(); // what the real one's claim does
});
vi.mock("#core/server/utils/phone-notify", () => ({ deliverVoicemail: (id: string) => deliverVoicemail(id), notifyPhoneUsage: vi.fn(async () => {}) }));

const { sweepPhone, holdIsOver } = await import("#core/server/utils/phone-sweep");

const line = (org = ORG) => db.rows("phone_lines").find((l) => l.organization === org)!;
const account = (org = ORG) => db.rows("phone_accounts").find((a) => a.organization === org)!;

function seed(org: string, state: string, over: { line?: object; account?: object; org?: object } = {}) {
  if (!db.rows("hoa_organizations").some((o) => o.id === org)) seedOrg({ id: org, slug: org, active_addons: {}, ...over.org });
  const sid = org === ORG ? NUMBER_SID : OTHER_NUMBER_SID;
  db.rows("phone_lines").push({
    id: `line-${org}`,
    organization: org,
    state,
    state_changed_at: ago(40 * DAY),
    phone_number: state === "released" ? null : org === ORG ? "+15105550142" : "+15105550143",
    twilio_number_sid: state === "released" ? null : sid,
    show_on_site: true,
    ...over.line,
  });
  db.rows("phone_accounts").push({
    id: `pa-${org}`,
    organization: org,
    twilio_subaccount_sid: org === ORG ? SUB_SID : OTHER_SUB_SID,
    twilio_subaccount_status: state === "suspended" || state === "released" ? "suspended" : "active",
    suspended_at: null,
    ...over.account,
  });
}

/** A held line: add-on off, suspended, hold started `days` ago. */
const held = (org: string, days: number, over: { line?: object; account?: object; org?: object } = {}) =>
  seed(org, "suspended", { ...over, account: { suspended_at: ago(days * DAY), ...over.account }, org: { active_addons: {}, ...over.org } });

beforeEach(() => {
  stubPhoneGlobals();
  h.beforeBatch = null;
  delivered.length = 0;
  deliverVoicemail.mockClear();
  renderLineVoice.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  twilio.numbersRemove.mockImplementation(async () => {
    events.push("twilio:remove");
    return true;
  });
  // recoverStalePurchase deletes a row; the shared fake has no delete.
  const base = (globalThis as any).getTypedDirectus();
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (o: any) => {
      if (o.op === "deleteItem") {
        db.tables[o.collection] = db.rows(o.collection).filter((r) => r.id !== o.id);
        events.push(`delete:${o.collection}`);
        return null;
      }
      return base.request(o);
    },
  }));
});

describe("the hold's date", () => {
  it("is over only after 30 full days, and a missing or bad date is not over", () => {
    const now = NOW.getTime();
    expect(holdIsOver(ago(29 * DAY), now)).toBe(false);
    expect(holdIsOver(ago(30 * DAY), now)).toBe(false);
    expect(holdIsOver(ago(30 * DAY + 1), now)).toBe(true);
    expect(holdIsOver(null, now)).toBe(false);
    expect(holdIsOver("not a date", now)).toBe(false);
  });
});

describe("step 1: release", () => {
  it("keeps a number on day 29 and releases it on day 31, clearing the hold", async () => {
    held(ORG, 29);
    held(OTHER, 31);
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(1);
    expect(twilio.numbersRemove).toHaveBeenCalledTimes(1);
    expect(twilio.numbersRemove).toHaveBeenCalledWith(OTHER_NUMBER_SID);
    expect(line(ORG)).toMatchObject({ state: "suspended", phone_number: "+15105550142", twilio_number_sid: NUMBER_SID });
    expect(account(ORG).suspended_at).not.toBeNull();
    expect(line(OTHER)).toMatchObject({ state: "released", phone_number: null, twilio_number_sid: null, show_on_site: false });
    expect(account(OTHER).suspended_at).toBeNull();
    expect(account(OTHER).twilio_subaccount_status).toBe("suspended");
  });

  it("keeps a number when the line itself went off under 30 days ago, whatever the hold date says", async () => {
    held(ORG, 40, { line: { state_changed_at: ago(2 * DAY) } });
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(0);
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line(ORG)).toMatchObject({ state: "suspended", phone_number: "+15105550142" });
  });

  it("does not release while the add-on is on, and brings the line back instead", async () => {
    held(ORG, 40, { org: { active_addons: { phone_line: true } } });
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(0);
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line().state).toBe("active");
    expect(account().suspended_at).toBeNull();
  });

  it("does not release a line that is not suspended, or one with no start of the hold", async () => {
    seed(ORG, "active", { account: { suspended_at: ago(60 * DAY) } });
    held(OTHER, 31, { account: { suspended_at: null } });
    await sweepPhone({ now: NOW });
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line(OTHER).state).not.toBe("released");
  });

  it("reads again before it releases: an add-on turned back on in between keeps the number", async () => {
    held(ORG, 31);
    h.beforeBatch = (specs) => {
      if (specs.line && specs.account && !specs.lines) db.rows("hoa_organizations").find((o) => o.id === ORG)!.active_addons = { phone_line: true };
    };
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(0);
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line()).toMatchObject({ phone_number: "+15105550142" });
  });

  it("keeps the number when the second read fails", async () => {
    held(ORG, 31);
    h.beforeBatch = (specs) => {
      if (specs.line && specs.account && !specs.lines) db.failReads = true;
    };
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(0);
    expect(out.failed).toBe(1);
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line()).toMatchObject({ state: "suspended", phone_number: "+15105550142" });
  });

  it("keeps the number when the start of the hold moved in between (a newer hold)", async () => {
    held(ORG, 31);
    h.beforeBatch = (specs) => {
      if (specs.line && specs.account && !specs.lines) account().suspended_at = ago(2 * DAY);
    };
    await sweepPhone({ now: NOW });
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
  });

  it("keeps the number when its SID is not a Twilio number's, such as a purchase's claim mark", async () => {
    held(ORG, 31, { line: { twilio_number_sid: "claim-0123456789abcdef01234567" } });
    await sweepPhone({ now: NOW });
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line().state).toBe("suspended");
  });

  it("when Twilio refuses while the account is suspended: reactivates, removes, suspends again", async () => {
    held(ORG, 31);
    let first = true;
    twilio.numbersRemove.mockImplementation(async () => {
      events.push("twilio:remove");
      if (first) {
        first = false;
        throw Object.assign(new Error("account suspended"), { status: 403, code: 20003 });
      }
      return true;
    });
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(1);
    const order = events.filter((e) => e.startsWith("twilio:"));
    expect(order).toEqual(["twilio:remove", "twilio:account:active", "twilio:remove", "twilio:account:suspended"]);
    expect(line().state).toBe("released");
    expect(account().twilio_subaccount_status).toBe("suspended");
  });

  it("keeps the number, and the hold, when Twilio will not remove it", async () => {
    held(ORG, 31);
    twilio.numbersRemove.mockImplementation(async () => {
      throw Object.assign(new Error("down"), { status: 500, code: 20500 });
    });
    twilio.accountsUpdate.mockImplementation(async () => {
      throw Object.assign(new Error("down"), { status: 500 });
    });
    const out = await sweepPhone({ now: NOW });
    expect(out.released).toBe(0);
    expect(out.failed).toBe(1);
    expect(line()).toMatchObject({ state: "suspended", phone_number: "+15105550142" });
    expect(account().suspended_at).not.toBeNull();
  });

  it("one community failing does not stop the next", async () => {
    held(ORG, 40);
    held(OTHER, 40);
    twilio.numbersRemove.mockImplementation(async (sid: string) => {
      if (sid === NUMBER_SID) throw Object.assign(new Error("down"), { status: 500 });
      return true;
    });
    const out = await sweepPhone({ now: NOW });
    expect(out).toMatchObject({ released: 1, failed: 1 });
    expect(line(ORG).state).toBe("suspended");
    expect(line(OTHER).state).toBe("released");
  });

  it("treats a community whose add-ons could not be read as unknown, and keeps the number", async () => {
    held(ORG, 40);
    db.tables.hoa_organizations = []; // the line's community row is gone: fake inlines `{ id }` only
    await sweepPhone({ now: NOW });
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line().state).toBe("suspended");
  });
});

describe("step 2: heal", () => {
  it("add-on off but the line active: the line is held and Twilio suspended", async () => {
    seed(ORG, "active", { org: { active_addons: {} } });
    const out = await sweepPhone({ now: NOW });
    expect(out.healedOff).toBe(1);
    expect(line().state).toBe("suspended");
    expect(account().suspended_at).not.toBeNull();
    expect(account().twilio_subaccount_status).toBe("suspended");
  });

  it("add-on off, line suspended, but Twilio still active: Twilio is suspended and the hold's first start is kept", async () => {
    const start = ago(3 * DAY);
    held(ORG, 3, { account: { suspended_at: start, twilio_subaccount_status: "active" } });
    const out = await sweepPhone({ now: NOW });
    expect(out.healedOff).toBe(1);
    expect(account().twilio_subaccount_status).toBe("suspended");
    expect(account().suspended_at).toBe(start);
  });

  it("add-on off and everything already held: nothing to do", async () => {
    held(ORG, 3);
    const out = await sweepPhone({ now: NOW });
    expect(out).toMatchObject({ healedOff: 0, healedOn: 0, released: 0 });
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
  });

  it("add-on on but the line suspended: Twilio is reactivated, the line is active, the hold cleared", async () => {
    held(ORG, 3, { org: { active_addons: { phone_line: true } } });
    const out = await sweepPhone({ now: NOW });
    expect(out.healedOn).toBe(1);
    expect(line().state).toBe("active");
    expect(account().suspended_at).toBeNull();
    expect(account().twilio_subaccount_status).toBe("active");
  });

  it("add-on on, line active, Twilio still suspended: Twilio is reactivated", async () => {
    seed(ORG, "active", { org: { active_addons: { phone_line: true } }, account: { twilio_subaccount_status: "suspended" } });
    const out = await sweepPhone({ now: NOW });
    expect(out.healedOn).toBe(1);
    expect(account().twilio_subaccount_status).toBe("active");
  });

  it("when reactivating fails the line stays suspended, and the next run tries again", async () => {
    held(ORG, 3, { org: { active_addons: { phone_line: true } } });
    twilio.accountsUpdate.mockRejectedValue({ status: 500 });
    await sweepPhone({ now: NOW });
    expect(line().state).toBe("suspended");
    twilio.accountsUpdate.mockImplementation(async () => ({}));
    await sweepPhone({ now: NOW });
    expect(line().state).toBe("active");
  });
});

describe("step 3: stale purchases", () => {
  const pending = (org: string, minutes: number, over: object = {}) =>
    seed(org, "pending", { org: { active_addons: { phone_line: true } }, line: { state_changed_at: ago(minutes * MIN), twilio_number_sid: "claim-0123456789abcdef01234567", ...over } });

  it("a number found on the sub-account makes the line active, with its SID, and the usage triggers are made", async () => {
    pending(ORG, 6);
    twilio.ownedList.mockImplementation(async () => [{ sid: NUMBER_SID, phoneNumber: "+15105550142" }]);
    const out = await sweepPhone({ now: NOW });
    expect(out).toMatchObject({ stale: 1, recoveredActive: 1 });
    expect(line()).toMatchObject({ state: "active", phone_number: "+15105550142", twilio_number_sid: NUMBER_SID });
    expect(twilio.triggersCreate).toHaveBeenCalledTimes(2);
    expect(account().alert_trigger_sid).toBeTruthy();
  });

  it("a number not found deletes a row that was new", async () => {
    pending(ORG, 6, { twilio_number_sid: null });
    const out = await sweepPhone({ now: NOW });
    expect(out.recoveredDeleted).toBe(1);
    expect(db.rows("phone_lines")).toHaveLength(0);
    expect(twilio.triggersCreate).not.toHaveBeenCalled();
  });

  it("a reused row with no menu is put back too, so its greeting is kept", async () => {
    pending(ORG, 6, { greeting_text: "Welcome to Elm Court." });
    const out = await sweepPhone({ now: NOW });
    expect(out).toMatchObject({ recoveredReleased: 1, recoveredDeleted: 0 });
    expect(line()).toMatchObject({ state: "released", phone_number: null, twilio_number_sid: null, greeting_text: "Welcome to Elm Court." });
  });

  it("a number not found puts a reused row back to released, with no claim mark left", async () => {
    pending(ORG, 6);
    db.rows("phone_directory_entries").push({ id: "e-1", line: `line-${ORG}`, organization: ORG });
    const out = await sweepPhone({ now: NOW });
    expect(out.recoveredReleased).toBe(1);
    expect(line()).toMatchObject({ state: "released", phone_number: null, twilio_number_sid: null });
  });

  it("a purchase under five minutes old is left alone", async () => {
    pending(ORG, 4);
    const out = await sweepPhone({ now: NOW });
    expect(out.stale).toBe(0);
    expect(line()).toMatchObject({ state: "pending", twilio_number_sid: "claim-0123456789abcdef01234567" });
    expect(twilio.ownedList).not.toHaveBeenCalled();
  });

  it("when Twilio cannot be asked nothing changes and the run goes on", async () => {
    pending(ORG, 6);
    pending(OTHER, 6);
    twilio.ownedList.mockImplementation(async (q: any) => {
      if (q.phoneNumber === "+15105550142") throw Object.assign(new Error("down"), { status: 500 });
      return [{ sid: OTHER_NUMBER_SID, phoneNumber: "+15105550143" }];
    });
    const out = await sweepPhone({ now: NOW });
    expect(out).toMatchObject({ failed: 1, recoveredActive: 1 });
    expect(line(ORG)).toMatchObject({ state: "pending", twilio_number_sid: "claim-0123456789abcdef01234567" });
    expect(line(OTHER).state).toBe("active");
  });

  it("a recovered line whose add-on went off meanwhile is held at once", async () => {
    pending(ORG, 6);
    db.rows("hoa_organizations")[0].active_addons = {};
    twilio.ownedList.mockImplementation(async () => [{ sid: NUMBER_SID, phoneNumber: "+15105550142" }]);
    await sweepPhone({ now: NOW });
    expect(line().state).toBe("suspended");
    expect(account().suspended_at).not.toBeNull();
  });
});

describe("step 4: usage", () => {
  const active = (over: object = {}) =>
    seed(ORG, "active", { org: { active_addons: { phone_line: true } }, account: { usage_month: "2026-12", usage_usd: 1, usage_checked_at: ago(60 * MIN), ...over } });

  it("refreshes a line with a call since its last check, and not one without", async () => {
    active();
    db.rows("phone_calls").push({ id: "c-1", organization: ORG, date_created: ago(30 * MIN), outcome: "voicemail", notified_at: ago(20 * MIN) });
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(1);
    expect(twilio.usageList).toHaveBeenCalledTimes(1);
    expect(Date.parse(account().usage_checked_at)).toBeGreaterThanOrEqual(NOW.getTime() - 1000);
    twilio.usageList.mockClear();
    // A call that began up to an hour and a quarter before the last check may have ended, and been billed, since.
    db.rows("phone_calls")[0].date_created = ago(90 * MIN);
    account().usage_checked_at = ago(60 * MIN);
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(1);
    twilio.usageList.mockClear();
    db.rows("phone_calls")[0].date_created = ago(180 * MIN);
    account().usage_checked_at = ago(60 * MIN);
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(0);
    expect(twilio.usageList).not.toHaveBeenCalled();
  });

  it("makes missing triggers again for an active line, and none in a dry run", async () => {
    active();
    await sweepPhone({ now: NOW, dry: true });
    expect(twilio.triggersCreate).not.toHaveBeenCalled();
    await sweepPhone({ now: NOW });
    expect(twilio.triggersCreate).toHaveBeenCalled();
  });

  it("refreshes every active line whose figures are from an earlier month", async () => {
    active({ usage_month: "2026-11" });
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(1);
    expect(account().usage_month).toBe("2026-12");
  });

  it("ignores another community's calls and a line with no sub-account", async () => {
    active();
    db.rows("phone_calls").push({ id: "c-2", organization: OTHER, date_created: ago(5 * MIN) });
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(0);
    account().twilio_subaccount_sid = null;
    account().usage_month = "2026-11";
    expect((await sweepPhone({ now: NOW })).usageRefreshed).toBe(0);
  });
});

describe("step 6: prompt files", () => {
  it("says how many went, passes the dry run on, and a failure is only counted", async () => {
    cleanPromptFiles.mockResolvedValueOnce(3);
    expect(await sweepPhone({ now: NOW, dry: true })).toMatchObject({ promptFiles: 3, failed: 0 });
    expect(cleanPromptFiles).toHaveBeenLastCalledWith({ now: NOW, dry: true });
    cleanPromptFiles.mockRejectedValueOnce(new Error("down"));
    expect(await sweepPhone({ now: NOW })).toMatchObject({ promptFiles: 0, failed: 1 });
  });
});

describe("step 5: voicemails", () => {
  const call = (id: string, over: object = {}) => db.rows("phone_calls").push({ id, organization: ORG, outcome: "voicemail", date_created: ago(15 * MIN), notified_at: null, ...over });

  it("delivers one over ten minutes old and under two days, and only once", async () => {
    call("v-late");
    call("v-new", { date_created: ago(5 * MIN) });
    call("v-old", { date_created: ago(3 * DAY) });
    call("v-sent", { notified_at: ago(10 * MIN) });
    call("v-missed", { outcome: "no_answer" });
    expect((await sweepPhone({ now: NOW })).voicemails).toBe(1);
    expect(delivered).toEqual(["v-late"]);
    expect((await sweepPhone({ now: NOW })).voicemails).toBe(0);
    expect(delivered).toEqual(["v-late"]);
  });

  it("tries again one whose server stopped mid-way, and leaves one being sent now", async () => {
    call("v-stopped", { notify_claimed_at: ago(12 * MIN) });
    call("v-sending", { notify_claimed_at: ago(2 * MIN) });
    expect((await sweepPhone({ now: NOW })).voicemails).toBe(1);
    expect(delivered).toEqual(["v-stopped"]);
  });

  it("a delivery that fails does not stop the next", async () => {
    call("v-1");
    call("v-2");
    deliverVoicemail.mockImplementationOnce(async () => {
      throw new Error("mail down");
    });
    const out = await sweepPhone({ now: NOW });
    expect(out.failed).toBe(1);
    expect(deliverVoicemail).toHaveBeenCalledTimes(2);
  });
});

describe("a dry run", () => {
  it("counts everything and writes nothing, and asks Twilio for nothing", async () => {
    held(ORG, 40);
    seed(OTHER, "active", { org: { active_addons: {} } });
    db.rows("phone_calls").push({ id: "v-1", organization: ORG, outcome: "voicemail", date_created: ago(30 * MIN), notified_at: null });
    const before = JSON.stringify(db.tables);
    events.length = 0;
    const out = await sweepPhone({ now: NOW, dry: true });
    expect(out).toMatchObject({ dry: true, released: 1, healedOff: 1, voicemails: 1 });
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(events.filter((e) => !e.startsWith("batch:"))).toEqual([]);
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(twilio.accountsUpdate).not.toHaveBeenCalled();
    expect(deliverVoicemail).not.toHaveBeenCalled();
  });
});

describe("GET /api/phone/sweep", () => {
  const SECRET = "cron-secret-fixture";
  let handler: (event: any) => Promise<any>;
  const event = (headers: Record<string, string> = {}, query: Record<string, string> = {}) => ({ headers, query });

  beforeEach(async () => {
    process.env.CRON_SECRET = SECRET;
    vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
    vi.stubGlobal("getQuery", (e: any) => e.query);
    vi.stubGlobal("getHeader", (e: any, name: string) => e.headers[name]);
    vi.stubGlobal("getUserSession", async () => ({}));
    const config = (globalThis as any).useRuntimeConfig();
    config.public.directusRoleAppAdmin = "role-app-admin";
    handler = (await import("#core/server/api/phone/sweep")).default as any;
    (await import("#core/server/utils/job-heartbeat"))._resetJobHeartbeat();
  });

  it("refuses a caller without the cron secret, and does nothing", async () => {
    held(ORG, 40);
    await expect(handler(event())).rejects.toMatchObject({ statusCode: 401 });
    await expect(handler(event({ authorization: "Bearer wrong" }))).rejects.toMatchObject({ statusCode: 401 });
    delete process.env.CRON_SECRET;
    await expect(handler(event({ authorization: "Bearer " }))).rejects.toMatchObject({ statusCode: 401 });
    expect(twilio.numbersRemove).not.toHaveBeenCalled();
    expect(line().state).toBe("suspended");
  });

  it("runs for the cron secret and records a heartbeat with counts only", async () => {
    held(ORG, 40);
    const out = await handler(event({ authorization: `Bearer ${SECRET}` }));
    expect(out).toMatchObject({ dry: false, released: 1 });
    const beat = db.rows("ops_job_heartbeats").find((r) => r.id === "phone-sweep");
    expect(beat).toMatchObject({ last_status: "ok", last_via: "cron", last_summary: expect.objectContaining({ released: 1 }) });
    expect(JSON.stringify(beat)).not.toContain(NUMBER_SID);
    expect(JSON.stringify(beat)).not.toContain("5105550142");
  });

  it("?dry=1 writes nothing, not even a heartbeat", async () => {
    held(ORG, 40);
    const out = await handler(event({ authorization: `Bearer ${SECRET}` }, { dry: "1" }));
    expect(out).toMatchObject({ dry: true, released: 1 });
    expect(line().state).toBe("suspended");
    expect(db.rows("ops_job_heartbeats")).toHaveLength(0);
  });

  it("is scheduled every 15 minutes, and the ops health page knows the job", async () => {
    const crons = (await import("../../vercel.json")).default.crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    const job = OPS_JOBS.find((j) => j.key === "phone-sweep");
    expect(job).toMatchObject({ label: "Phone line sweep", runner: "vercel", everyMinutes: 15, source: "/api/phone/sweep", schedule: "*/15 * * * *" });
    expect(crons).toContainEqual({ path: "/api/phone/sweep", schedule: job!.schedule });
  });
});
