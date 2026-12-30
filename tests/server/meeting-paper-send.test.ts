/**
 * Telling the audience (docs/plan-meeting-papers.md §5, §7): who a send reaches, the
 * once-per-version claim, a demo community's no-email rule, and an honest result.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleAgenda as makeAgenda, MEETING } from "./__fixtures__/meeting-paper-samples";

// One set of blocks: the fixture makes new ids each call, and a version is its content.
const AGENDA = makeAgenda();
const sampleAgenda = () => AGENDA;

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const state = {
  audience: ["u1", "u2", "u3", "u4"],
  users: [
    { id: "u1", email: "a@x.test", notification_preferences: null },
    { id: "u2", email: "b@x.test", notification_preferences: { meeting: false, meeting_bell: false } },
    { id: "u3", email: "c@x.test", notification_preferences: { _email: false } },
    { id: "u4", email: "bounced@x.test", notification_preferences: null },
  ] as any[],
  claimed: new Set<string>(),
  demo: false,
  logged: true,
  emailSent: undefined as number | undefined,
  /** Members with no account. */
  addresses: [] as any[],
};
const notify = vi.fn(async (o: any) => ({ bell: o.recipientUserIds.length, push: 0, email: 0 }));
const email = vi.fn(async (o: any) => state.emailSent ?? o.recipientUserIds.length + o.recipientAddresses.length);

vi.mock("#core/server/utils/notification-events", () => ({ orgAudienceUserIds: async () => state.audience, orgAudienceWithoutAccounts: async () => state.addresses }));
vi.mock("#core/server/utils/org-members", () => ({ scopeRecipientsToOrg: async (_o: string, ids: string[]) => ids }));
vi.mock("#core/server/utils/demo", () => ({ shouldBlockDemoEmail: async () => state.demo }));
vi.mock("#core/server/utils/email-compliance", () => ({ emailComplianceSchema: async () => ({ members: true }), ensureUnsubscribeTokens: async (_d: unknown, m: any[]) => m }));
vi.mock("#core/server/utils/notify", () => ({ notifyUsers: (o: any) => notify(o) }));
vi.mock("#core/server/utils/transactional-email", () => ({ sendBrandedTransactionalEmail: (o: any) => email(o) }));
vi.mock("#core/server/utils/reminders", () => ({
  reminderSchema: async () => state.logged,
  directusReminderStore: () => ({
    existingKeys: async (keys: string[]) => new Set(keys.filter((k) => state.claimed.has(k))),
    insertLogs: async (rows: any[]) => {
      if (rows.some((r) => state.claimed.has(r.reminder_key))) throw Object.assign(new Error("dup"), { code: "RECORD_NOT_UNIQUE" });
      rows.forEach((r) => state.claimed.add(r.reminder_key));
      return rows.map((_, i) => `log${i}`);
    },
    insertLog: async (r: any) => {
      if (state.claimed.has(r.reminder_key)) throw Object.assign(new Error("dup"), { code: "RECORD_NOT_UNIQUE" });
      state.claimed.add(r.reminder_key);
      return "log";
    },
    settleLogs: async () => {},
  }),
}));

import { alreadyToldCount, paperVersionKey, planPaperSend, sendPaperNotice } from "#core/server/utils/meeting-paper-send";

const USERS0 = structuredClone(state.users);
beforeEach(() => {
  state.users = structuredClone(USERS0);
  state.audience = ['u1', 'u2', 'u3', 'u4'];
  state.claimed.clear();
  state.demo = false;
  state.logged = true;
  state.emailSent = undefined;
  state.addresses = [];
  notify.mockClear();
  email.mockClear();
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" } }));
  for (const m of ["info", "warn", "log", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "readUsers") return state.users;
      if (op.op === "readItems" && op.collection === "hoa_members") return [{ email: "bounced@x.test" }];
      return [];
    },
  }));
});

const input = async (over: Record<string, any> = {}) => ({
  orgId: "org-a",
  paperId: "paper-1",
  meeting: { id: "m1", ...MEETING, target_audience: "owners" },
  org: { name: "Lenox Plaza", timezone: "America/New_York" },
  kind: "agenda" as const,
  status: "posted" as const,
  blocks: sampleAgenda(),
  pdfFileId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  revised: false,
  plan: await planPaperSend("org-a", { target_audience: "owners" }),
  ...over,
});

describe("who it reaches", () => {
  it("each person's own choices apply: email off, meetings off, a bounced address", async () => {
    const plan = await planPaperSend("org-a", { target_audience: "owners" });
    expect(plan.audience).toEqual(["u1", "u2", "u3", "u4"]);
    expect(plan.emailTo).toEqual(["u1"]); // u2 muted meetings, u3 has email off, u4 bounced
    expect(plan.bellTo).toEqual(["u1", "u3", "u4"]); // u2 muted meetings
  });

  it("a demo community: bell and push, no email", async () => {
    state.demo = true;
    const plan = await planPaperSend("org-a", { target_audience: "all" });
    expect(plan.emailTo).toEqual([]);
    expect(plan.demo).toBe(true);
    const r = await sendPaperNotice(await input({ plan }));
    expect(email).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ email: 0, told: 4, demo: true, skipped: null });
  });
});

describe("members with no account", () => {
  const LOU = { id: "m9", email: "lou@x.test", first_name: "Lou", unsubscribe_token: "t" };

  it("are emailed once per version, never belled, and counted", async () => {
    state.addresses = [LOU];
    const r = await sendPaperNotice(await input());
    expect(r).toMatchObject({ told: 5, email: 2, emailFailed: 0 });
    expect(email.mock.calls[0]![0].recipientAddresses).toEqual([{ email: "lou@x.test", first_name: "Lou", memberId: "m9", unsubscribeToken: "t" }]);
    expect(notify.mock.calls[0]![0].recipientUserIds).toEqual(["u1", "u2", "u3", "u4"]);
    expect(await sendPaperNotice(await input())).toMatchObject({ skipped: "already-sent", already: 5 });
    expect(email).toHaveBeenCalledOnce();
    expect(email.mock.calls[0]![0].track).toBe(true);
  });

  it("a community where nobody has an account still gets it", async () => {
    state.audience = [];
    state.addresses = [LOU];
    expect(await sendPaperNotice(await input())).toMatchObject({ skipped: null, told: 1, email: 1, bell: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it("an address an account holder already has follows that person's choices; a demo community emails nobody", async () => {
    state.addresses = [{ ...LOU, email: "C@x.test" }]; // u3's, who has email off
    expect((await planPaperSend("org-a", { target_audience: "all" })).addresses).toEqual([]);
    state.addresses = [LOU];
    state.demo = true;
    expect((await planPaperSend("org-a", { target_audience: "all" })).addresses).toEqual([]);
  });
});

describe("one send per posted version", () => {
  it("the dry run's count is who the send then emails", async () => {
    const plan = await planPaperSend("org-a", { target_audience: "owners" });
    const r = await sendPaperNotice(await input({ plan }));
    expect(r).toMatchObject({ skipped: null, told: 4, email: 1, emailFailed: 0 });
    expect(email.mock.calls[0]![0].recipientUserIds).toEqual(["u1"]);
    expect(email.mock.calls[0]![0]).toMatchObject({ category: "meeting", letter: true });
  });

  it("a second click sends nothing, and the dry run now counts nobody", async () => {
    await sendPaperNotice(await input());
    const key = paperVersionKey("agenda", sampleAgenda());
    expect(await alreadyToldCount("paper-1", key, ["u1"])).toBe(1);
    notify.mockClear();
    email.mockClear();
    const second = await sendPaperNotice(await input());
    expect(second).toMatchObject({ skipped: "already-sent", told: 0, already: 4 });
    expect(notify).not.toHaveBeenCalled();
    expect(email).not.toHaveBeenCalled();
  });

  it("two people posting at once: the second finds the keys taken", async () => {
    const [a, b] = await Promise.all([sendPaperNotice(await input()), sendPaperNotice(await input())]);
    expect([a.told, b.told].sort()).toEqual([0, 4]);
    expect(email).toHaveBeenCalledTimes(1);
  });

  it("changed blocks are a new version and send again", async () => {
    await sendPaperNotice(await input());
    const changed = [...sampleAgenda(), { id: "z", type: "item" as const, text: "New business", children: [] }];
    const r = await sendPaperNotice(await input({ blocks: changed }));
    expect(r).toMatchObject({ skipped: null, told: 4, email: 1 });
  });

  it("without the reminder log nothing is sent", async () => {
    state.logged = false;
    const r = await sendPaperNotice(await input());
    expect(r.skipped).toBe("no-log");
    expect(notify).not.toHaveBeenCalled();
    expect(email).not.toHaveBeenCalled();
  });
});

describe("honest results", () => {
  it("a partial email failure is counted, not hidden", async () => {
    state.audience = ["u1", "u4b"];
    state.users = [
      { id: "u1", email: "a@x.test", notification_preferences: null },
      { id: "u4b", email: "d@x.test", notification_preferences: null },
    ];
    const plan = await planPaperSend("org-a", { target_audience: "all" });
    state.emailSent = 1;
    const r = await sendPaperNotice(await input({ plan }));
    expect(r).toMatchObject({ email: 1, emailFailed: 1 });
    state.audience = ["u1", "u2", "u3", "u4"];
  });

  it("an email that throws does not throw out of the send", async () => {
    email.mockRejectedValueOnce(new Error("sendgrid down"));
    const r = await sendPaperNotice(await input());
    expect(r).toMatchObject({ email: 0, emailFailed: 1, told: 4 });
  });

  it("nobody in the audience: nothing to send", async () => {
    state.audience = [];
    const plan = await planPaperSend("org-a", { target_audience: "board_members" });
    expect((await sendPaperNotice(await input({ plan }))).skipped).toBe("nobody");
    state.audience = ["u1", "u2", "u3", "u4"];
  });
});
