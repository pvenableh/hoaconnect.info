/**
 * The webhook and a payment made from a pay link (docs/spec-pay-link.md §5.1,
 * §2.7, §3.3): one receipt and one "on its way" per payment, to the address on
 * file and the typed one; no `email` twin of the in-app notice; the link's
 * counters. The stateful Directus of the other webhook suites, so a replay
 * sees what the first delivery wrote.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { memoryBatch } from "./support/memory-batch";
import { LEDGER_UNIQUE, deliverChecked, stampEventId, type IdMode } from "./support/webhook-ids";

const { constructEvent, send, receiptDocs } = vi.hoisted(() => ({ constructEvent: vi.fn(), send: vi.fn(), receiptDocs: [] as any[] }));
vi.mock("#core/shared/reporting/receipt-pdf", async (importOriginal) => {
  const real = await importOriginal<typeof import("#core/shared/reporting/receipt-pdf")>();
  return {
    ...real,
    buildReceiptDoc: (input: Parameters<typeof real.buildReceiptDoc>[0]) => {
      receiptDocs.push(input);
      return real.buildReceiptDoc(input);
    },
  };
});

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
vi.mock("#core/server/utils/transactional-email", () => ({ sendBrandedTransactionalEmail: send }));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;
const { verifyPayToken, payLinkKeys } = await import("#core/shared/billing/pay-link-token");

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const LINK = "66666666-6666-4666-8666-666666666666";
const OPERATING = "fund-operating";
const SECRET = Buffer.alloc(32, 7).toString("base64");

type Edit = (object: any) => void;
let db: MemoryDirectus;
let notices: any[];
let rawBody: string;
let idMode: IdMode;

/** A bank fixture as a pay link's payment made it: the same event, with the link in its metadata. */
function event(name: string, edit?: Edit) {
  const ev = JSON.parse(readFileSync(resolve(__dirname, "fixtures/stripe", name), "utf8"));
  Object.assign(ev.data.object.metadata, { paid_via: "pay_link", pay_link_id: LINK, receipt_to: "payer@example.com" });
  delete ev.data.object.receipt_email;
  edit?.(ev.data.object);
  return JSON.stringify(ev);
}
const deliver = async (body: string) => {
  rawBody = body;
  return deliverChecked(() => handler({} as H3Event), { ops: () => db.ops });
};
const twice = async (body: string) => {
  await deliver(body);
  await deliver(body);
};
const link = () => db.one("pay_links", LINK)!;
const tx = () => db.all("payment_transactions")[0]!;
const mails = () => send.mock.calls.map((c) => c[0] as any);
const receipts = () => mails().filter((m) => m.subject.startsWith("Receipt from"));
const onItsWay = () => mails().filter((m) => m.subject.includes("is on its way"));
const to = (m: any) => m.recipientAddresses.map((a: any) => a.email);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
  db = new MemoryDirectus({
    payment_transactions: ["stripe_payment_intent_id"],
    payment_allocations: ["dedupe_key"],
    payment_requests: ["dedupe_key"],
    ...LEDGER_UNIQUE,
  });
  idMode = "new event id";
  notices = [];
  send.mockImplementation(async (o: any) => o.recipientAddresses.length);
  db.seed("hoa_organizations", [{ id: ORG, name: "Oak Court", slug: "oak-court", stripe_connect_account_id: "acct_1Qfixture", payments_test_mode: true }]);
  db.seed("hoa_members", [{ id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: null }]);
  db.seed("hoa_units", [{ id: "unit-201", unit_number: "201" }]);
  db.seed("hoa_member_units", [{ member_id: MEMBER, unit_id: "unit-201", end_date: null }]);
  db.seed("payment_requests", [
    { id: REQUEST, organization: ORG, member: MEMBER, unit: "unit-201", title: "November dues", request_type: "monthly_dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-11-01", paid_at: null },
  ]);
  db.seed("finance_funds", [{ id: OPERATING, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
  db.seed("pay_links", [{ id: LINK, organization: ORG, member: MEMBER, expires_at: "2099-01-01T00:00:00.000Z", revoked_at: null, paid_count: 0, card_failures: null }]);

  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({
    stripeSecretKeyTest: "sk_test_x",
    stripeSecretKeyLive: "",
    payLinkSecret: SECRET,
    payLinkSecretPrevious: "",
    public: { appUrl: "https://app.test" },
  }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => stampEventId(rawBody, idMode));
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal(
    "readItemsBatch",
    memoryBatch(db, { m2o: { "hoa_members.user": "directus_users", "hoa_member_units.member_id": "hoa_members", "hoa_member_units.unit_id": "hoa_units", "payment_requests.unit": "hoa_units" } }),
  );
  vi.stubGlobal("creditWallet", vi.fn());
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, r: any) => (notices.push(r), true));
  vi.stubGlobal("notifyPaymentOnItsWay", async () => true);
  vi.stubGlobal("notifyPaymentReturned", async () => true);
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});
afterEach(() => vi.unstubAllEnvs());

describe.each(["same event id", "new event id"] as const)("a pay link's payment, delivered twice (%s)", (mode) => {
  beforeEach(() => {
    idMode = mode;
  });

  it("on its way: one email, to the address on file and the typed one", async () => {
    await twice(event("payment_intent.processing.bank.json"));
    expect(onItsWay()).toHaveLength(1);
    expect(to(onItsWay()[0])).toEqual(["dana@example.com", "payer@example.com"]);
    expect(onItsWay()[0]).toMatchObject({ essential: true, recipientUserIds: [] });
    expect(tx().metadata.on_its_way_sent_at).toBeTruthy();
    expect(receipts()).toEqual([]);
    expect(link().paid_count).toBe(0);
  });

  it("cleared: one receipt with its PDF, one paid count, and no email twin of the notice", async () => {
    await twice(event("payment_intent.processing.bank.json"));
    await twice(event("payment_intent.succeeded.bank.json"));
    expect(receipts()).toHaveLength(1);
    const [mail] = receipts();
    expect(to(mail)).toEqual(["dana@example.com", "payer@example.com"]);
    expect(mail.subject).toBe("Receipt from Oak Court (test mode)");
    expect(mail.bodyHtml).toContain("November dues: $250.00");
    expect(mail.bodyHtml).toContain("Bank fee: $3.00");
    expect(mail.bodyHtml).toContain("Total: $253.00");
    expect(mail.attachments).toEqual([expect.objectContaining({ type: "application/pdf" })]);
    // The PDF names the home, not the person: the typed address may be anyone holding the link (S4).
    expect(receiptDocs.at(-1)).toMatchObject({ paidBy: "Unit 201" });
    expect(JSON.stringify(receiptDocs.at(-1))).not.toMatch(/Dana|Reyes/);
    expect(link()).toMatchObject({ paid_count: 1, last_paid_at: expect.any(String) });
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.every((n) => n.skipEmail === true)).toBe(true);
    // The button lands on this link's page, with the autopay offer.
    expect(mail.cta.label).toBe("Create Your Account");
    const token = mail.cta.href.match(/^https:\/\/app\.test\/pay\/([^?]+)\?account=1$/)?.[1];
    expect(verifyPayToken(token, payLinkKeys(SECRET, ""), new Date())).toMatchObject({ linkId: LINK });
  });
});

describe("what gets no email", () => {
  it("an ordinary payment: the notice keeps its email, and the link is untouched", async () => {
    const plain: Edit = (o) => {
      delete o.metadata.paid_via;
      delete o.metadata.pay_link_id;
    };
    await deliver(event("payment_intent.processing.bank.json", plain));
    await deliver(event("payment_intent.succeeded.bank.json", plain));
    expect(mails()).toEqual([]);
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.some((n) => n.skipEmail)).toBe(false);
    expect(link().paid_count).toBe(0);
  });

  it("a link of another household", async () => {
    link().member = "99999999-9999-4999-8999-999999999999";
    await deliver(event("payment_intent.succeeded.bank.json"));
    expect(mails()).toEqual([]);
    expect(link().paid_count).toBe(0);
  });

  it("the same address typed as on file is written once", async () => {
    await deliver(
      event("payment_intent.succeeded.bank.json", (o) => {
        o.metadata.receipt_to = "Dana@Example.com";
      }),
    );
    expect(to(receipts()[0])).toEqual(["dana@example.com"]);
  });
});

describe("declined cards", () => {
  const declined = event("payment_intent.payment_failed.bank.json", (o) => {
    o.payment_method_types = ["card"];
    o.last_payment_error = { code: "card_declined", payment_method: { type: "card" } };
  });

  it("counts one per event towards the pause", async () => {
    idMode = "same event id";
    await twice(declined);
    expect(link().card_failures).toEqual([{ at: expect.any(String) }]);
  });

  it("does not count a bank payment's return", async () => {
    await deliver(event("payment_intent.payment_failed.bank.json"));
    expect(link().card_failures).toBeNull();
  });
});
