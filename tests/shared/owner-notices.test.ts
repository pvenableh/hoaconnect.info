/**
 * The billing worker's owner notices (docs/spec-payments-owner.md §6): the
 * channels a member gets, the new bills once per run, the year-end statement
 * and the treasurer's word when an autopay notice cannot be emailed.
 */
import { describe, expect, it, vi } from "vitest";
import {
  noticeWaitedTooLong,
  ownerChannels,
  runPostedNotices,
  yearEndRecipients,
  yearEndYear,
  type OwnerNotice,
} from "../../scripts/lib/owner-notices";
import type { PostedCharge } from "#core/shared/billing/posted-notices";

const charge = (): PostedCharge => ({ id: "c1", member: "m1", unit: "u1", title: "December dues", request_type: "monthly_dues", amount: 400, amount_remaining: 400, due_date: "2026-12-01", status: "active", source: "schedule" });

const pass = async (charges: PostedCharge[], over: { dryRun?: boolean; testMode?: boolean } = {}) => {
  const sent: OwnerNotice[] = [];
  const told = await runPostedNotices(
    { charges, methods: [], memberIds: ["m1"], fundNames: {}, today: "2026-11-20", testMode: !!over.testMode, dryRun: !!over.dryRun },
    {
      send: vi.fn(async (_m: string, n: OwnerNotice) => (sent.push(n), true)),
      stamp: async (ids) => {
        for (const c of charges) if (ids.includes(c.id)) c.metadata = { posted_notice_at: "now" };
      },
      log: () => {},
    },
  );
  return { told, sent };
};

describe("runPostedNotices", () => {
  it("tells each bill once: the same charges again send nothing", async () => {
    const charges = [charge()];
    const first = await pass(charges, { testMode: true });
    expect(first.told).toBe(1);
    expect(first.sent[0]).toMatchObject({ notice: "payment_posted", subject: "New bill: December dues, $400.00 due Dec 1 (test mode)" });
    expect((await pass(charges)).told).toBe(0);
  });

  it("a dry run sends and stamps nothing", async () => {
    const charges = [charge()];
    expect(await pass(charges, { dryRun: true })).toEqual({ told: 0, sent: [] });
    expect(charges[0]!.metadata).toBeUndefined();
  });
});

describe("ownerChannels", () => {
  it("an optional notice's switch stops email and push, not the bell", () => {
    expect(ownerChannels({ payment_posted: false }, "payment_posted")).toEqual({ bell: true, push: false, email: false });
    expect(ownerChannels({}, "payment_posted")).toEqual({ bell: true, push: true, email: true });
  });

  it("an always-sent notice is emailed whatever is muted; a bounced address never is", () => {
    const muted = { _all: false, _email: false, payment: false };
    expect(ownerChannels(muted, "autopay_ten_day").email).toBe(true);
    expect(ownerChannels(muted, "autopay_ten_day", { bounced: true }).email).toBe(false);
    expect(ownerChannels(muted, "payment_posted").email).toBe(false);
  });
});

describe("year-end statement", () => {
  it("is announced from January 2, for the year before", () => {
    expect([yearEndYear("2027-01-01"), yearEndYear("2027-01-02"), yearEndYear("2027-02-01")]).toEqual([null, 2026, null]);
  });

  it("goes once to each household with lines last year", () => {
    const rows = [
      { id: "a", member: "m1", due_date: "2026-03-01" },
      { id: "b", member: "m1", due_date: "2026-12-01" },
      { id: "c", member: "m2", due_date: "2027-01-01" },
      { id: "d", member: "m3", due_date: "2026-05-01", metadata: { year_end_notices: ["2026"] } },
    ];
    expect(yearEndRecipients(rows, 2026)).toEqual([{ member: "m1", chargeId: "b" }]);
  });
});

it("an autopay notice that cannot be emailed reaches the treasurer three days past due", () => {
  expect(noticeWaitedTooLong(["2026-12-01"], "2026-12-03")).toBe(false);
  expect(noticeWaitedTooLong(["2026-12-15", "2026-12-01"], "2026-12-04")).toBe(true);
  expect(noticeWaitedTooLong([null], "2026-12-04")).toBe(false);
});
