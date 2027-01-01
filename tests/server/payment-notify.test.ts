/**
 * "Payment received" (Earnest parity round 3, Phase 5b): who is told, what it
 * says, and that it never throws into the payment that triggered it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ notify: vi.fn(), hrefs: vi.fn() }));
vi.mock("#core/server/utils/pay-links", () => ({ payLinkHrefs: h.hrefs }));
vi.mock("#core/server/utils/notify", () => ({ notifyUsers: h.notify }));
vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ cmd: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "updateItem", collection, id, data }),
}));

import { notifyChargesPosted, notifyPaymentReceived, notifyPaymentReturned, paymentReceivedMessage } from "#core/server/utils/payment-notify";

const directus = (rows: unknown) => ({ request: vi.fn(async () => rows) });

// The dates below are 2026's: another year's are written with the year.
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
  h.notify.mockReset();
  h.notify.mockResolvedValue({ bell: 1, push: 1, email: 0 });
  h.hrefs.mockReset();
  h.hrefs.mockResolvedValue(new Map());
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" } }));
});

describe("paymentReceivedMessage", () => {
  it("says how much, and for what when that is short", () => {
    expect(paymentReceivedMessage(450, "usd", "November dues")).toBe("We received your payment of $450.00 for November dues. Thank you.");
    expect(paymentReceivedMessage(12.5, "usd", null)).toBe("We received your payment of $12.50. Thank you.");
    expect(paymentReceivedMessage(5, "usd", "x".repeat(200))).toBe("We received your payment of $5.00. Thank you.");
  });
});

describe("notifyPaymentReceived", () => {
  const input = { organizationId: "org-1", memberId: "m1", amount: 250, currency: "usd", label: "January dues" };

  it("gives the member who paid a bell and a push, linking to their payments", async () => {
    const d = directus([{ user: "user-1" }]);
    expect(await notifyPaymentReceived(d, input)).toBe(true);
    expect(d.request.mock.calls[0]![0]).toMatchObject({ collection: "hoa_members", query: { filter: { id: { _eq: "m1" }, organization: { _eq: "org-1" } } } });
    expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-1",
      recipientUserIds: ["user-1"],
      category: "payment",
      notice: "payment_received",
      subject: "Payment received: $250.00",
      message: "We received your payment of $250.00 for January dues. Thank you.",
      path: "/payments",
      origin: "https://app.test",
      email: expect.objectContaining({ cta: { label: "See Payments", path: "/payments" } }),
    }));
  });

  it("paid by the owner's representative: both are told, the owner that it was made for them", async () => {
    const d = directus([{ id: "m1", user: "user-1" }, { id: "m2", user: { id: "user-2" }, first_name: "Sandra", last_name: "Reyes" }]);
    expect(await notifyPaymentReceived(d, { ...input, paidByMemberId: "m2" })).toBe(true);
    expect(h.notify.mock.calls.map(([n]) => [n.recipientUserIds, n.message])).toEqual([
      [["user-2"], "We received your payment of $250.00 for January dues. Thank you."],
      [["user-1"], "Sandra Reyes made a payment for you. We received the payment of $250.00 for January dues."],
    ]);
  });

  it("reads the member inside the community: another community's member id finds nobody", async () => {
    const d = directus([]);
    expect(await notifyPaymentReceived(d, input)).toBe(false);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("a member with no app account has nobody to tell", async () => {
    expect(await notifyPaymentReceived(directus([{ user: null }]), input)).toBe(false);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("takes a user object as well as an id", async () => {
    expect(await notifyPaymentReceived(directus([{ user: { id: "user-2" } }]), input)).toBe(true);
    expect(h.notify.mock.calls[0]![0].recipientUserIds).toEqual(["user-2"]);
  });

  it("a pay link's payment keeps the bell and push, with no email twin (D-116)", async () => {
    expect(await notifyPaymentReceived(directus([{ user: "user-1" }]), { ...input, skipEmail: true })).toBe(true);
    expect(h.notify.mock.calls[0]![0]).toMatchObject({ recipientUserIds: ["user-1"], notice: "payment_received" });
    expect(h.notify.mock.calls[0]![0]).not.toHaveProperty("email");
  });

  it("skips a payment with no org, member or amount", async () => {
    for (const bad of [{ ...input, organizationId: null }, { ...input, memberId: null }, { ...input, amount: 0 }]) {
      expect(await notifyPaymentReceived(directus([{ user: "u" }]), bad)).toBe(false);
    }
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("never throws into the payment that triggered it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    h.notify.mockRejectedValue(new Error("push provider down"));
    expect(await notifyPaymentReceived(directus([{ user: "user-1" }]), input)).toBe(false);
    const broken = { request: vi.fn(async () => { throw new Error("directus down"); }) };
    expect(await notifyPaymentReceived(broken, input)).toBe(false);
  });
});

/** Answers each collection with its rows; writes are kept. */
const byCollection = (rows: Record<string, unknown[]>) => {
  const writes: any[] = [];
  return { writes, request: vi.fn(async (op: any) => (op.cmd === "updateItem" ? (writes.push(op), {}) : (rows[op.collection] ?? []))) };
};
const CHARGES = [
  { id: "c1", member: "m1", unit: "u1", title: "December dues", request_type: "monthly_dues", amount: 320, amount_remaining: 320, due_date: "2026-12-01", fund: "op", status: "active" },
  { id: "c2", member: "m1", unit: "u1", title: "December dues", request_type: "monthly_dues", amount: 80, amount_remaining: 80, due_date: "2026-12-01", fund: "res", status: "active" },
];
const FUNDS = [{ id: "op", name: "Operating" }, { id: "res", name: "Reserve savings" }];

describe("the receipt lists each bill on its own line", () => {
  it("in the bell and the email, with the fee line and the receipt button", async () => {
    const d = byCollection({ hoa_members: [{ user: "user-1" }], payment_requests: CHARGES, finance_funds: FUNDS });
    await notifyPaymentReceived(d, {
      organizationId: "org-1", memberId: "m1", amount: 403, currency: "usd", feeCents: 300, transactionId: "tx-1",
      lines: [{ chargeId: "c1", fundId: "op", amountCents: 32000 }, { chargeId: "c2", fundId: "res", amountCents: 8000 }],
    });
    const sent = h.notify.mock.calls[0]![0];
    expect(sent.message.split("\n")).toEqual([
      "We received your payment of $403.00.",
      "December dues: $400.00 (Operating $320.00, Reserve savings $80.00)",
      "Processing fee: $3.00",
    ]);
    expect(sent.email.cta).toEqual({ label: "View Receipt", path: "/payments", href: "https://app.test/money-docs/receipt/tx-1?org=org-1" });
  });
});

describe("notifyPaymentReturned", () => {
  it("says why and what is still owed, is always sent, and keeps the amount off the lock screen", async () => {
    const d = byCollection({ hoa_members: [{ id: "m1", user: "user-1" }], payment_requests: [{ amount_remaining: 250 }], hoa_board_members: [] });
    vi.stubGlobal("getTypedDirectus", () => d);
    await notifyPaymentReturned(d, { organizationId: "org-1", memberId: "m1", amount: 253, reason: "insufficient_funds", chargeIds: ["c1"], testMode: true }).catch(() => {});
    const sent = h.notify.mock.calls[0]![0];
    expect(sent).toMatchObject({ notice: "payment_failed", essential: true, subject: "Your $253.00 payment did not go through (test mode)" });
    expect(sent.message).toContain("Your bank returned it: insufficient funds. $250.00 is still owed.");
    expect(sent.email.cta.label).toBe("Pay Again");
    expect(sent.pushText.title + sent.pushText.body).not.toMatch(/\$/);
    expect(sent.email.cta).not.toHaveProperty("href");
  });

  it("the billed owner's button opens their pay link; a representative keeps /payments", async () => {
    h.hrefs.mockResolvedValue(new Map([["m1", "https://app.test/pay/tok"]]));
    const d = byCollection({ hoa_members: [{ id: "m1", user: "user-1" }, { id: "m2", user: "user-2" }], payment_requests: [], hoa_board_members: [] });
    vi.stubGlobal("getTypedDirectus", () => d);
    await notifyPaymentReturned(d, { organizationId: "org-1", memberId: "m1", paidByMemberId: "m2", amount: 253 }).catch(() => {});
    expect(h.hrefs).toHaveBeenCalledWith("org-1", ["m1"]);
    const owners = h.notify.mock.calls.map((c) => c[0]).filter((n) => n.notice === "payment_failed");
    expect(owners.map((n) => [n.recipientUserIds, n.email.cta.href, n.path])).toEqual([
      [["user-1"], "https://app.test/pay/tok", "/payments"],
      [["user-2"], undefined, "/payments"],
    ]);
  });
});

describe("notifyChargesPosted", () => {
  const read = (charges: unknown[]) => byCollection({ hoa_members: [{ id: "m1", user: "user-1" }], finance_funds: FUNDS, hoa_organizations: [{}], payment_methods: [], payment_requests: charges as unknown[] });

  it("one notice for the bill, and the charges are stamped so a second call says nothing", async () => {
    const d = read([]);
    const charges = CHARGES.map((c) => ({ ...c, metadata: {} as Record<string, unknown> }));
    expect(await notifyChargesPosted(d, { organizationId: "org-1", charges })).toBe(1);
    expect(h.notify.mock.calls[0]![0]).toMatchObject({ notice: "payment_posted", subject: "New bill: December dues, $400.00 due Dec 1", email: { cta: { label: "Pay $400.00", path: "/payments" } } });
    expect(d.writes.map((w) => [w.id, !!w.data.metadata.posted_notice_at])).toEqual([["c1", true], ["c2", true]]);
    const stamped = charges.map((c, i) => ({ ...c, metadata: d.writes[i]!.data.metadata }));
    expect(await notifyChargesPosted(d, { organizationId: "org-1", charges: stamped })).toBe(0);
  });

  it("asks once for the posting's links and puts one on the email button only", async () => {
    h.hrefs.mockResolvedValue(new Map([["m1", "https://app.test/pay/tok"]]));
    await notifyChargesPosted(read([]), { organizationId: "org-1", charges: CHARGES.map((c) => ({ ...c, metadata: {} })) });
    expect(h.hrefs).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0]![0]).toMatchObject({ path: "/payments", email: { cta: { path: "/payments", href: "https://app.test/pay/tok" } } });
  });
});
