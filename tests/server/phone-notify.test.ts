/**
 * Voicemail delivery and the spend notices (docs/spec-phone-line.md §9.2, §12,
 * §14.8, §16 PH.7): who is told, once, with the transcript escaped and never
 * logged. `notifyUsers` is a recorder; Directus is an in-memory fake whose
 * update-by-filter is NOT atomic (it selects, waits, then writes), as the real
 * one is. No email, push or Directus write is real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillPartial } from "#core/server/utils/email-partials";

const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  barrier: null as null | { need: number; seen: number; open: Promise<void>; go: () => void },
  failBoard: false,
  notified: [] as any[],
  notifyFails: false,
  onNotify: null as null | (() => void),
  demo: false,
  admins: ["uAd", "uAd2"] as string[],
  writes: [] as any[],
  n: 0,
}));

vi.mock("node:crypto", async (orig) => ({ ...(await orig<typeof import("node:crypto")>()), randomInt: () => ++h.n }));
vi.mock("#core/server/utils/twilio-master", () => ({ isPhoneConfigured: () => true }));
vi.mock("#core/server/utils/phone-account", () => ({ PHONE_ACCOUNT_FIELDS: ["id"], phoneEnvLimit: () => 15 }));
vi.mock("#core/server/utils/phone-line", () => ({ PHONE_LINE_FIELDS: ["id"] }));
vi.mock("#core/server/utils/notification-events", () => ({ adminUserIds: async () => h.admins }));
vi.mock("#core/server/utils/demo", () => ({ shouldBlockDemoEmail: async () => h.demo }));
vi.mock("#core/server/utils/notify", () => ({
  notifyUsers: async (o: any) => {
    if (h.notifyFails) throw Object.assign(new Error(`could not send: ${o.message}`), { name: "SendError" });
    h.onNotify?.();
    h.notified.push(o);
    return { bell: o.recipientUserIds.length, push: 0, email: 0 };
  },
}));
vi.mock("@directus/sdk", () => ({ updateItems: (collection: string, query: any, data: any) => ({ op: "updateItems", collection, query, data }) }));

function matches(row: any, f: any): boolean {
  if (!f) return true;
  return Object.entries(f).every(([k, v]: [string, any]) => {
    if (k === "_and") return v.every((x: any) => matches(row, x));
    if ("_eq" in v) return row[k] === v._eq;
    if ("_null" in v) return (row[k] == null) === v._null;
    if ("_in" in v) return v._in.includes(row[k]);
    return true;
  });
}

vi.mock("#core/server/utils/directus-graphql", () => ({
  readItemsBatch: async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    for (const [k, s] of Object.entries<any>(specs)) {
      if (s.collection === "hoa_board_members" && h.failBoard) throw new Error("directus down");
      out[k] = (h.rows[s.collection] ?? []).filter((r) => (s.collection === "hoa_board_members" ? true : matches(r, s.filter))).map((r) => structuredClone(r));
    }
    return out;
  },
}));

const directus = {
  request: async (o: any) => {
    if (o.op !== "updateItems") throw new Error("unexpected op");
    // Select, then (optionally) wait for the other claimer to have selected too, then write.
    const hit = (h.rows[o.collection] ?? []).filter((r) => matches(r, o.query.filter));
    const b = h.barrier;
    if (b && o.data.notify_claimed_at) {
      if (++b.seen >= b.need) b.go();
      await b.open;
    }
    for (const r of hit) Object.assign(r, o.data);
    h.writes.push({ data: o.data, rows: hit.length });
    return hit;
  },
};

const { deliverVoicemail, notifyPhoneUsage, claimTuning, nextFirst, usageNotice } = await import("#core/server/utils/phone-notify");
const { voicemailEmail, sampleVoicemail, bellExcerpt, cleanTranscript } = await import("#core/server/utils/phone-voicemail-email");

const ORG = "org-1";
const SECRET = "the gate code is 4417";
const call = (over: Record<string, any> = {}) => ({
  id: "call-1",
  organization: ORG,
  outcome: "voicemail",
  from_number: "+15555550123",
  date_created: "2026-11-03T19:42:00.000Z",
  voicemail_for: "person",
  board_title: null,
  routed_member: "m-2",
  entry_label: "The neighbor",
  voicemail_duration: 42,
  transcription: SECRET,
  transcription_status: "completed",
  notified_at: null,
  notify_claimed_at: null,
  ...over,
});

function world(callOver: Record<string, any> = {}, boardOver?: any[]) {
  h.rows = {
    phone_calls: [call(callOver)],
    hoa_organizations: [{ id: ORG, name: "Oak Court", slug: "oak", timezone: "America/New_York", is_demo: false }],
    hoa_members: [],
    hoa_board_members: boardOver ?? [
      { title: "president", status: "published", term_start: "2025-01-01", term_end: null, hoa_member: { id: "m-1", user: "u-1", status: "active", phone: null, first_name: "Pat", last_name: "Lee" } },
    ],
  };
}
// Members not on the board are read by id: serve them from here.
const members: Record<string, any> = {
  "m-2": { id: "m-2", organization: ORG, user: "u-2", status: "active", phone: null, first_name: "Ana", last_name: "Ruiz" },
  "m-3": { id: "m-3", organization: ORG, user: null, status: "active", phone: null, first_name: "No", last_name: "Login" },
  "m-4": { id: "m-4", organization: ORG, user: "u-4", status: "inactive", phone: null, first_name: "Left", last_name: "Town" },
};

let logs: string[];
beforeEach(() => {
  h.notified = [];
  h.writes = [];
  h.barrier = null;
  h.failBoard = false;
  h.notifyFails = false;
  h.onNotify = null;
  h.demo = false;
  h.admins = ["uAd", "uAd2"];
  h.n = 0;
  claimTuning.settleMs = 5;
  vi.stubGlobal("getTypedDirectus", () => directus);
  vi.stubGlobal("useRuntimeConfig", () => ({}));
  logs = [];
  for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
  world();
  h.rows.hoa_members = Object.values(members);
});
afterEach(() => vi.restoreAllMocks());

const told = () => h.notified.flatMap((n) => n.recipientUserIds);

describe("deliverVoicemail: who is told", () => {
  it("a person's voicemail reaches only them", async () => {
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
    expect(told()).toEqual(["u-2"]);
    expect(told()).not.toContain("uAd");
  });

  it("a seat's voicemail reaches whoever holds it today, including an older message", async () => {
    world({ board_title: "president", routed_member: "m-1" });
    h.rows.hoa_members = Object.values(members);
    await deliverVoicemail("call-1");
    expect(told()).toEqual(["u-1"]);

    // The seat changes hands: the same (older) message goes to the new holder.
    world({ board_title: "president", routed_member: "m-1" }, [
      { title: "president", status: "published", term_start: "2025-01-01", term_end: "2026-06-30", hoa_member: { id: "m-1", user: "u-1", status: "active", phone: null } },
      { title: "president", status: "published", term_start: "2026-07-01", term_end: null, hoa_member: { id: "m-5", user: "u-5", status: "active", phone: null } },
    ]);
    h.notified = [];
    await deliverVoicemail("call-1");
    expect(told()).toEqual(["u-5"]);
  });

  it("a vacant seat, a holder with no sign-in or who left, and a member with no sign-in or who left go to all admins", async () => {
    for (const over of [
      { board_title: "treasurer", routed_member: null },
      { routed_member: "m-3" },
      { routed_member: "m-4" },
      { routed_member: null },
    ]) {
      world(over);
      h.rows.hoa_members = Object.values(members);
      h.notified = [];
      await deliverVoicemail("call-1");
      expect(told()).toEqual(["uAd", "uAd2"]);
    }
    world({ board_title: "president", routed_member: "m-1" }, [
      { title: "president", status: "published", term_start: "2025-01-01", term_end: null, hoa_member: { id: "m-1", user: null, status: "active", phone: null } },
    ]);
    h.notified = [];
    await deliverVoicemail("call-1");
    expect(told()).toEqual(["uAd", "uAd2"]);
  });

  it("a voicemail-only choice (admins) goes to every admin, never to the person it names", async () => {
    world({ voicemail_for: "admins", routed_member: "m-2" });
    h.rows.hoa_members = Object.values(members);
    await deliverVoicemail("call-1");
    expect(told()).toEqual(["uAd", "uAd2"]);
    expect(told()).not.toContain("u-2");
  });

  it("with nobody to tell, nobody gets anything: no bell row, push or email", async () => {
    h.admins = [];
    world({ voicemail_for: "admins" });
    await deliverVoicemail("call-1");
    expect(h.notified).toEqual([]);
  });

  it("says what the spec says: category, item, path, bell text", async () => {
    await deliverVoicemail("call-1");
    expect(h.notified[0]).toMatchObject({
      organizationId: ORG,
      category: "phone",
      collection: "phone_calls",
      item: "call-1",
      path: "/voicemail?call=call-1",
      subject: "Voicemail from (555) 555-0123",
      message: SECRET,
    });
  });

  it("a call that is not a voicemail, or is gone, tells nobody and claims nothing", async () => {
    world({ outcome: "missed" });
    await deliverVoicemail("call-1");
    await deliverVoicemail("nope");
    expect(h.notified).toEqual([]);
    expect(h.writes).toEqual([]);
  });
});

describe("deliverVoicemail: once", () => {
  it("called twice in a row, it delivers once", async () => {
    await deliverVoicemail("call-1");
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
    expect(h.rows.phone_calls[0].notified_at).toBeTruthy();
  });

  it("two webhooks together, both having selected the empty row before either wrote, deliver once", async () => {
    let go!: () => void;
    h.barrier = { need: 2, seen: 0, open: new Promise<void>((r) => (go = r)), go: () => go() };
    await Promise.all([deliverVoicemail("call-1"), deliverVoicemail("call-1")]);
    // Both really did write (the claim is not atomic), and one of them noticed it had lost.
    expect(h.writes.filter((w) => w.data.notify_claimed_at).length).toBe(2);
    expect(h.notified).toHaveLength(1);
  });

  it("five together deliver once", async () => {
    let go!: () => void;
    h.barrier = { need: 5, seen: 0, open: new Promise<void>((r) => (go = r)), go: () => go() };
    await Promise.all(Array.from({ length: 5 }, () => deliverVoicemail("call-1")));
    expect(h.notified).toHaveLength(1);
  });

  it("a row already notified is left alone", async () => {
    world({ notified_at: "2026-11-03T19:50:00.000Z" });
    await deliverVoicemail("call-1");
    expect(h.notified).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it("if reading the audience fails, the claim is put back so the sweep can try again", async () => {
    h.failBoard = true;
    await deliverVoicemail("call-1");
    expect(h.notified).toEqual([]);
    expect(h.rows.phone_calls[0]).toMatchObject({ notified_at: null, notify_claimed_at: null });
    h.failBoard = false;
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
  });

  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

  it("a claim another server made just now is left to it", async () => {
    world({ notify_claimed_at: minutesAgo(5) });
    await deliverVoicemail("call-1");
    expect(h.notified).toEqual([]);
    expect(h.writes).toEqual([]);
  });

  it("a claim whose server stopped is taken over after ten minutes, once, even by two at a time", async () => {
    world({ notify_claimed_at: minutesAgo(11) });
    h.rows.hoa_members = Object.values(members);
    let go!: () => void;
    h.barrier = { need: 2, seen: 0, open: new Promise<void>((r) => (go = r)), go: () => go() };
    await Promise.all([deliverVoicemail("call-1"), deliverVoicemail("call-1")]);
    expect(h.notified).toHaveLength(1);
    expect(told()).toEqual(["u-2"]);
    expect(h.rows.phone_calls[0].notified_at).toBeTruthy();
  });

  it("the second try is marked before it sends, so there is never a third", async () => {
    world({ notify_claimed_at: minutesAgo(11) });
    h.onNotify = () => expect(h.rows.phone_calls[0].notified_at).toBeTruthy();
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
  });

  it("the first try is marked only after it sends, so a server that stops leaves it to be tried again", async () => {
    h.onNotify = () => expect(h.rows.phone_calls[0]).toMatchObject({ notified_at: null, notify_claimed_at: expect.any(String) });
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
    expect(h.rows.phone_calls[0].notified_at).toBeTruthy();
  });

  it("a send that throws is not repeated: some may have been told", async () => {
    h.notifyFails = true;
    await deliverVoicemail("call-1");
    expect(h.rows.phone_calls[0].notified_at).toBeTruthy();
  });

  it("if sending fails after the claim, it does not throw and does not log the transcript", async () => {
    h.notifyFails = true;
    await expect(deliverVoicemail("call-1")).resolves.toBeUndefined();
    expect(logs.join("\n")).not.toContain(SECRET);
    expect(logs.join("\n")).not.toContain("555-0123");
  });
});

describe("deliverVoicemail: the words", () => {
  it("never logs the transcript or the caller's number, on any path", async () => {
    await deliverVoicemail("call-1");
    world({ voicemail_for: "admins" });
    h.admins = [];
    await deliverVoicemail("call-1");
    expect(logs.join("\n")).not.toContain(SECRET);
    expect(logs.join("\n")).not.toContain("5555550123");
  });

  it("escapes a transcript with HTML in the email, in the filled template and in the text part", async () => {
    const evil = `<script>alert(1)</script> & "quotes" <img src=x onerror=y>\nsecond line`;
    world({ transcription: evil });
    h.rows.hoa_members = Object.values(members);
    await deliverVoicemail("call-1");
    const email = h.notified[0].email;
    const filled = fillPartial(email.contentPartial.source, { bodyPadding: "0", greeting: "", greetingPadding: "0", headingFont: "x", buttonBg: "#000", buttonColor: "#fff", ctaHref: "https://app.test/oak/voicemail?call=call-1", ctaLabel: "Listen", ...email.contentPartial.vars });
    expect(filled).not.toContain("<script");
    expect(filled).not.toContain("<img");
    expect(filled).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;");
    expect(filled).toContain("<br />second line");
    expect(email.bodyHtml).not.toContain("<script");
    expect(email.bodyHtml).not.toContain("<img");
  });

  it("the email says what §14.8 says", async () => {
    await deliverVoicemail("call-1");
    const e = h.notified[0].email;
    expect(e.subject).toBe("Voicemail from (555) 555-0123");
    expect(e.heading).toBe("You have a voicemail");
    expect(e.cta).toEqual({ label: "Listen", path: "/voicemail?call=call-1" });
    const v = e.contentPartial.vars;
    expect(v.intro).toBe("Someone called Oak Court and asked for The neighbor.");
    expect(v.factRows).toContain("(555) 555-0123");
    expect(v.factRows).toContain("0:42");
    expect(v.factRows).toContain("The neighbor");
    // The community's clock: 19:42 UTC on Nov 3 is 2:42 PM in New York.
    expect(v.factRows).toContain("Nov 3, 2:42 PM EST");
    expect(v.transcriptHeading).toBe("What they said");
    expect(v.transcriptNote).toBe("Written out by a computer, so some words may be wrong.");
  });

  it("an admin's copy says someone left a message on the phone line, for The board when there is no choice", async () => {
    world({ voicemail_for: "admins", entry_label: null });
    await deliverVoicemail("call-1");
    const v = h.notified[0].email.contentPartial.vars;
    expect(v.intro).toBe("Someone left a message on the Oak Court phone line.");
    expect(v.factRows).toContain("The board");
  });

  it("no transcript (failed, or not back yet at the sweep): the bell invites listening, the email says so, and no transcript block is made", async () => {
    for (const over of [{ transcription_status: "failed", transcription: null }, { transcription_status: "pending", transcription: null }]) {
      world(over);
      h.rows.hoa_members = Object.values(members);
      h.notified = [];
      await deliverVoicemail("call-1");
      expect(h.notified[0].message).toBe("Listen to the message.");
      const v = h.notified[0].email.contentPartial.vars;
      expect(v.transcript).toBe("");
      expect(v.noTranscript).toBe("We couldn't write this one out. You can still listen to it.");
    }
  });

  it("the bell shows the first 140 characters", () => {
    const long = "word ".repeat(60);
    const b = bellExcerpt(long);
    expect(b.length).toBeLessThanOrEqual(140);
    expect(b.endsWith("…")).toBe(true);
    expect(bellExcerpt("  \n ")).toBe("Listen to the message.");
    expect(cleanTranscript("a\u0000b\u0007c\r\nd")).toBe("abc\nd");
  });

  it("an unknown caller reads as one", () => {
    const e = voicemailEmail({ ...sampleVoicemail("Oak"), from: "anonymous" });
    expect(e.subject).toBe("Voicemail from Unknown caller");
  });
});

describe("demo and the email", () => {
  it("a demo community gets its bell row and no email", async () => {
    h.demo = true;
    await deliverVoicemail("call-1");
    expect(h.notified).toHaveLength(1);
    expect(h.notified[0].email).toBeNull();
  });
});

describe("notifyPhoneUsage", () => {
  it("80%: every admin, the spec's words, the phone page", async () => {
    await notifyPhoneUsage(ORG, "alert");
    expect(h.notified).toHaveLength(1);
    const n = h.notified[0];
    expect(n.recipientUserIds).toEqual(["uAd", "uAd2"]);
    expect(n).toMatchObject({ category: "phone", collection: "phone_accounts", path: "/admin/phone", subject: "Your phone line has used 80% of this month's calls" });
    expect(n.message).toMatch(/^At 100%, callers can only leave a voicemail until [A-Z][a-z]+ 1\.$/);
    expect(n.email.cta).toEqual({ label: "See your phone line", path: "/admin/phone" });
    expect(n.email.contentPartial).toBeUndefined();
  });

  it("100%: voicemail only until the 1st", async () => {
    await notifyPhoneUsage(ORG, "blocked");
    const n = h.notified[0];
    expect(n.subject).toMatch(/^Your phone line is voicemail only until [A-Z][a-z]+ 1$/);
    expect(n.message).toMatch(/^You've used this month's calls\. Callers can still leave a voicemail, and calls go through again on [A-Z][a-z]+ 1\.$/);
  });

  it("names the right 1st, including across the year", () => {
    expect(nextFirst(new Date("2026-12-16T10:00:00Z"))).toBe("January 1");
    expect(nextFirst(new Date("2026-01-31T23:59:00Z"))).toBe("February 1");
    expect(usageNotice("blocked", new Date("2026-03-05T00:00:00Z")).subject).toBe("Your phone line is voicemail only until April 1");
  });

  it("a demo community gets the bell and no email; no admins, nothing; a failure never throws", async () => {
    h.demo = true;
    await notifyPhoneUsage(ORG, "alert");
    expect(h.notified[0].email).toBeNull();
    h.notified = [];
    h.admins = [];
    await notifyPhoneUsage(ORG, "alert");
    expect(h.notified).toEqual([]);
    h.admins = ["uAd"];
    h.notifyFails = true;
    await expect(notifyPhoneUsage(ORG, "blocked")).resolves.toBeUndefined();
  });
});
