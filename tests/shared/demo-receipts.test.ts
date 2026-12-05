/**
 * Demo receipts (core/shared/demo/receipts.ts): every charge the demo seed
 * marks paid gets a payment, linked as a real one is, with a method and a
 * reference; a re-run writes nothing new, and the seed's own payments whose
 * charge is gone are cleared.
 */
import { describe, it, expect } from "vitest";
import { demoOfflineFacts, demoPaymentFor, planDemoDeposits, planDemoPayments, SEEDED_CHARGE_NOTES } from "#core/shared/demo/receipts";
import { DEMO_SEED_NOTE } from "#core/shared/demo/round3";
import { chargeIdsOf, chargeReceipt, paymentMethodLabel, paymentReference, paymentsCovering } from "#core/shared/billing/charge-detail";

const ORG = "org-demo";
const paidCharge = (id: string, member: string, paidAt: string, over: Record<string, any> = {}) => ({
  id,
  organization: ORG,
  member,
  title: `Monthly dues — ${id}`,
  amount: "250.00",
  amount_paid: "250.00",
  paid_at: paidAt,
  status: "paid",
  notes: DEMO_SEED_NOTE,
  ...over,
});

const CHARGES = [
  paidCharge("c-jul", "m-owen", "2026-07-03T15:00:00.000Z"),
  paidCharge("c-aug", "m-owen", "2026-08-03T15:00:00.000Z"),
  paidCharge("c-sep", "m-owen", "2026-09-03T15:00:00.000Z", { notes: "Demo scenario" }),
  paidCharge("c-oct", "m-owen", "2026-10-03T15:00:00.000Z", { notes: "Demo scenario" }),
  paidCharge("c-bea", "m-bea", "2026-10-04T15:00:00.000Z"),
  paidCharge("c-nov", "m-owen", "2026-11-01T00:00:00.000Z", { status: "overdue", paid_at: null }),
  // Billed by the engine, not the seed: never the seed's to pay.
  paidCharge("c-engine", "m-owen", "2026-10-05T15:00:00.000Z", { notes: null }),
];

describe("planDemoPayments", () => {
  it("writes one payment for each paid charge the seed wrote, oldest first", () => {
    const { create, remove } = planDemoPayments(CHARGES, []);
    expect(create.map((p) => p.payment_request)).toEqual(["c-jul", "c-aug", "c-sep", "c-oct", "c-bea"]);
    expect(remove).toEqual([]);
    expect(SEEDED_CHARGE_NOTES).toContain("Demo scenario");
  });

  it("pays each member's two latest by card ending 4242, the rest as recorded by the community", () => {
    const { create } = planDemoPayments(CHARGES, []);
    const how = Object.fromEntries(create.map((p) => [p.payment_request, paymentMethodLabel({ id: "t", ...p })]));
    expect(how).toEqual({
      "c-jul": "Recorded by your community",
      "c-aug": "Recorded by your community",
      "c-sep": "Card ending 4242",
      "c-oct": "Card ending 4242",
      "c-bea": "Card ending 4242",
    });
  });

  it("writes nothing new on a second run", () => {
    const first = planDemoPayments(CHARGES, []);
    const have = first.create.map((p, i) => ({ id: `t-${i}`, payment_request: p.payment_request, status: p.status, notes: p.notes, date_created: p.date_created }));
    expect(planDemoPayments(CHARGES, have)).toEqual({ create: [], remove: [], redate: [] });
  });

  it("moves an older payment on a paid charge to the day the charge was paid", () => {
    const first = planDemoPayments(CHARGES, []);
    const jul = first.create.find((p) => p.payment_request === "c-jul")!;
    const older = { id: "t-old", payment_request: "c-jul", status: "succeeded", notes: null, date_created: "2026-07-21T18:00:00.000Z" };
    const plan = planDemoPayments(CHARGES, [older]);
    expect(plan.redate).toEqual([{ id: "t-old", date_created: jul.date_created }]);
    expect(plan.create.map((p) => p.payment_request)).not.toContain("c-jul");
  });

  it("leaves a charge a real payment already covers alone", () => {
    const real = [{ id: "t-real", payment_request: { id: "c-jul" }, status: "succeeded", notes: null }];
    expect(planDemoPayments(CHARGES, real).create.map((p) => p.payment_request)).not.toContain("c-jul");
  });

  it("clears only its own payments whose charge is gone or no longer paid", () => {
    const have = [
      { id: "t-orphan", payment_request: null, status: "succeeded", notes: DEMO_SEED_NOTE },
      { id: "t-unpaid", payment_request: "c-nov", status: "succeeded", notes: DEMO_SEED_NOTE },
      { id: "t-kept", payment_request: "c-jul", status: "succeeded", notes: DEMO_SEED_NOTE },
      { id: "t-visitor", payment_request: null, status: "succeeded", notes: null },
    ];
    const { create, remove } = planDemoPayments(CHARGES, have);
    expect(remove.sort()).toEqual(["t-orphan", "t-unpaid"]);
    expect(create.map((p) => p.payment_request)).not.toContain("c-jul");
  });
});

describe("demoPaymentFor", () => {
  it("links its charge the way real payments do, and reads as a receipt", () => {
    const offline = demoPaymentFor(CHARGES[0]!, false);
    expect(offline).toMatchObject({
      organization: ORG,
      member: "m-owen",
      payment_request: "c-jul",
      status: "succeeded",
      amount: 250,
      stripe_payment_intent_id: "manual_c-jul",
      notes: DEMO_SEED_NOTE,
      metadata: { payment_request_id: "c-jul" },
      date_created: "2026-07-03T15:00:00.000Z",
    });
    expect(chargeIdsOf(offline)).toEqual(["c-jul"]);

    const card = demoPaymentFor(CHARGES[3]!, true);
    expect(card).toMatchObject({ stripe_payment_method: "card", last4: "4242", stripe_charge_id: "demo_ch_coct" });
    const payments = paymentsCovering([{ id: "t-1", ...card }], "c-oct");
    expect(paymentReference(payments[0]!)).toBe("demo_ch_coct");
    expect(chargeReceipt(CHARGES[3]!, payments)).toMatchObject({ method: "Card ending 4242", amount: 250, reference: "demo_ch_coct" });
  });
});

describe("receivables fields (docs/spec-receivables.md §2)", () => {
  it("leaves the plan as it was until the schema is applied", () => {
    const { create, annotate } = planDemoPayments(CHARGES, []);
    expect(annotate).toBeUndefined();
    expect(create.every((p) => p.method === undefined && p.received_on === undefined)).toBe(true);
  });

  it("gives each offline payment a method, a reference and the day it was received; cards get none", () => {
    const { create } = planDemoPayments(CHARGES, [], { receivables: true });
    const jul = create.find((p) => p.payment_request === "c-jul")!;
    expect(jul).toMatchObject({ method: expect.any(String), received_on: "2026-07-03" });
    expect(jul).toEqual(planDemoPayments(CHARGES, [], { receivables: true }).create.find((p) => p.payment_request === "c-jul"));
    expect(create.find((p) => p.payment_request === "c-oct")!.method).toBeUndefined();
    expect(paymentMethodLabel({ id: "t", ...jul })).toMatch(/received Jul 3, 2026$/);
    expect(demoOfflineFacts("c-x", null).received_on).toBe("1970-01-01");
  });

  it("annotates the seed's older offline payments once, and not a card or a visitor's", () => {
    const old = [
      { id: "t-old", payment_request: "c-jul", status: "succeeded", notes: DEMO_SEED_NOTE, method: null, stripe_payment_intent_id: "manual_c-jul" },
      { id: "t-card", payment_request: "c-oct", status: "succeeded", notes: DEMO_SEED_NOTE, method: null, stripe_payment_intent_id: "demo_pi_coct" },
      { id: "t-real", payment_request: "c-aug", status: "succeeded", notes: null, method: null, stripe_payment_intent_id: "manual_c-aug" },
    ];
    const first = planDemoPayments(CHARGES, old, { receivables: true });
    expect(first.annotate).toEqual([{ id: "t-old", ...demoOfflineFacts("c-jul", "2026-07-03T15:00:00.000Z") }]);
    const again = old.map((p) => (p.id === "t-old" ? { ...p, method: first.annotate![0]!.method } : p));
    expect(planDemoPayments(CHARGES, again, { receivables: true }).annotate).toEqual([]);
  });
});

describe("planDemoDeposits", () => {
  const pay = (id: string, amount: number, on: string, over: Record<string, unknown> = {}) => ({
    id, status: "succeeded", amount, notes: DEMO_SEED_NOTE, method: "check", received_on: on, deposit: null, ...over,
  });
  const PAYMENTS = [
    pay("t1", 250, "2026-09-03"), pay("t2", 250, "2026-09-10"), pay("t3", 125.5, "2026-10-01"),
    pay("t4", 250, "2026-10-08"), pay("t5", 250, "2026-11-02"), pay("t6", 250, "2026-11-05"),
  ];

  it("closes the older cheques at a matching bank total and leaves the newest two open", () => {
    const plan = planDemoDeposits({ organization: ORG, payments: PAYMENTS, existing: [] });
    expect(plan.assign).toEqual({ closed: ["t1", "t2", "t3", "t4"], open: ["t5", "t6"] });
    expect(plan.create.find((d) => d.key === "closed")!.row).toMatchObject({ status: "closed", bank_total: 875.5, deposit_date: "2026-10-08", notes: DEMO_SEED_NOTE });
    expect(plan.create.find((d) => d.key === "open")!.row).toMatchObject({ status: "open", bank_total: null });
  });

  it("writes nothing once the seed has deposits, and skips filed, card and visitor payments", () => {
    expect(planDemoDeposits({ organization: ORG, payments: PAYMENTS, existing: [{ id: "d1" }] }).create).toEqual([]);
    const some = [pay("a", 10, "2026-01-01", { deposit: "d9" }), pay("b", 10, "2026-01-02", { method: null }), pay("c", 10, "2026-01-03", { notes: null }), pay("d", 10, "2026-01-04")];
    expect(planDemoDeposits({ organization: ORG, payments: some, existing: [] }).create).toEqual([]);
  });
});
