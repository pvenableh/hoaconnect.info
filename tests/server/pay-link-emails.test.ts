// The pay link in reminder and payment emails (docs/spec-pay-link.md §8.1,
// package 3.3): who gets it, one ask per send run, and `/payments` otherwise.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { composeReminder } from "#core/shared/reminders/messages";
import { groupReminders, type Reminder } from "#core/shared/reminders/rules";

const h = vi.hoisted(() => ({ issued: [] as string[][], fail: false }));
vi.mock("#core/server/utils/quickbooks", () => ({
  readBatchWithLead: async () => ({ read: {}, lead: false }),
  readBatchWithOwners: async () => ({ read: {}, lead: false, link: null, setup: null, owners: { charge: "app", credit: "app", online_payment: "app", offline_payment: "app", fund: "app" } }),
  schemaMissing: () => false,
}));
vi.mock("#core/server/utils/pay-quote", () => ({ readPayContext: async () => null }));

beforeEach(() => {
  h.issued = [];
  h.fail = false;
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" }, payLinkSecret: "", payLinkSecretPrevious: "" }));
});

const reminder = (over: Partial<Reminder>): Reminder =>
  ({
    key: "k",
    rule: "dues",
    stage: "due",
    member: "u1",
    audience: "billed",
    entity: { collection: "payment_requests", id: "c1" },
    template: "reminder-dues",
    vars: { amount: "$300.00", due: "Dec 1", due_iso: "2026-12-01", label: "Dues", amount_value: "300" },
    lines: [{ label: "Dues", amount: "$300.00", due: "Dec 1" }],
    channels: ["email"],
    urgency: "normal",
    essential: true,
    category: "payment",
    group: "dues:due:u1",
    ...over,
  }) as Reminder;

describe("whose link a reminder may carry", () => {
  const compose = (list: Reminder[]) => composeReminder(groupReminders(list)[0]!);

  it("the household's own, when every charge is the recipient's", () => {
    expect(compose([reminder({ billedMember: "m1" })]).payMemberId).toBe("m1");
  });

  it("none for a resident, or a mix of households", () => {
    expect(compose([reminder({ audience: "tenant" })]).payMemberId).toBeUndefined();
    const two = [reminder({ billedMember: "m1" }), reminder({ key: "k2", billedMember: "m2", entity: { collection: "payment_requests", id: "c2" } })];
    expect(compose(two).payMemberId).toBeUndefined();
    const own = [reminder({ billedMember: "m1" }), reminder({ key: "k2", entity: { collection: "payment_requests", id: "c2" } })];
    expect(compose(own).payMemberId).toBeUndefined();
  });
});

describe("payCtasFor", () => {
  it("answers /payments when links are off", async () => {
    const { payCtasFor, payCtaFor, payLinkHrefs } = await import("#core/server/utils/pay-links");
    const org = { id: "o1", slug: "oak" };
    expect((await payCtasFor(org, ["m1", "m2", "m1"])).get("m2")).toEqual({ label: "Pay Now", url: "https://app.test/oak/payments", linked: false });
    expect(await payCtaFor(org, "m1")).toMatchObject({ linked: false });
    expect((await payLinkHrefs("o1", ["m1"])).size).toBe(0);
  });
});
