// Who gets a launch letter and what it says they owe (package 5.3a,
// spec-payments-onboarding §4.2, §4.3, §4.5): households, figures against the
// pay quote, the first dues bill, the words, and the checks.
import { describe, expect, it } from "vitest";
import { feeWords, launchBill, launchChecks, noCodeReason, planLaunch, type LaunchInput } from "#core/shared/money/launch-kit";
import { renderLaunchEmail } from "#core/shared/money/launch-email";
import { quote } from "#core/shared/billing/quote";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";

const member = (id: string, first: string, extra: Record<string, unknown> = {}) => ({ id, first_name: first, last_name: "Ruiz", status: "active", email: `${id}@example.test`, ...extra });
const owner = (m: string, u: string, extra: Record<string, unknown> = {}) => ({ member_id: m, unit_id: u, member_type: "owner", status: "published", ...extra });
const charge = (id: string, m: string, u: string, amount: string, due: string, extra: Record<string, unknown> = {}) => ({
  id, member: m, unit: u, fund: "op", title: "Balance brought forward", status: "active", source: "opening", source_id: null, amount, amount_paid: "0.00", due_date: due, request_type: "balance_forward", metadata: { part: "assessments" }, ...extra,
});

function input(extra: Partial<LaunchInput> = {}): LaunchInput {
  return {
    orgId: "org",
    today: "2026-12-18",
    community: { line1: "1033 Lenox Ave", city: "Miami Beach", state: "FL", zip: "33139" },
    members: [member("ana", "Ana"), member("luis", "Luis"), member("tess", "Tess"), member("bo", "Bo", { email: null })],
    units: [{ id: "u1", unit_number: "101" }, { id: "u2", unit_number: "102" }, { id: "u3", unit_number: "103" }, { id: "u4", unit_number: "104" }],
    links: [
      owner("ana", "u1", { is_primary_unit: true }),
      owner("ana", "u2"),
      owner("luis", "u1", { is_primary_unit: false }),
      owner("bo", "u3"),
      owner("tess", "u1", { member_type: "tenant" }),
    ],
    charges: [charge("c1", "ana", "u1", "533.33", "2026-12-01"), charge("c2", "ana", "u2", "1073.34", "2026-12-01", { fund: "roof" })],
    credit: new Map(),
    pending: [],
    order: "due_date_then_type",
    schedules: [{ id: "dues", amount: 1600, cadence: "quarterly", frequency: "quarterly", bill_monthly: true, amount_source: "fixed", audience: { all: true }, start_date: "2027-01-01", generate_days_ahead: 14, status: "active", fund: "op", title: "Dues" }],
    scheduleCharges: [],
    funds: [{ id: "op", organization: "org", name: "Operating", kind: "operating", status: "active" }, { id: "roof", organization: "org", name: "Roof assessment", status: "active" }],
    modules: {},
    ...extra,
  };
}
const byMember = (i: LaunchInput, id: string) => planLaunch(i).households.find((h) => h.memberId === id)!;
const quoteOf = (i: LaunchInput, chargeIds: string[], heldCreditCents = 0) =>
  quote({
    charges: i.charges.map((c: any) => ({ id: c.id, fundId: c.fund, remainingCents: Math.round((Number(c.amount) - Number(c.amount_paid)) * 100), dueDate: c.due_date, requestType: c.request_type, part: "assessments" })),
    chargeIds,
    amountCents: null,
    heldCreditCents,
    method: "us_bank_account",
    communityState: "FL",
    fee: DEFAULT_FEE_SETTINGS,
    order: i.order,
    operatingFundId: "op",
  });

describe("households", () => {
  it("gives a two-home owner one letter, names co-owners, and leaves tenants out", () => {
    const plan = planLaunch(input());
    expect(plan.households.map((h) => h.memberId)).toEqual(["ana", "bo"]);
    const ana = plan.households[0]!;
    expect(ana.units.map((u) => u.label)).toEqual(["Unit 101", "Unit 102"]);
    expect(ana.names).toBe("Ana Ruiz and Luis Ruiz");
    expect(ana.greeting).toBe("Ana and Luis");
    expect(ana.recipients.map((r) => r.email)).toEqual(["ana@example.test", "luis@example.test"]);
    expect(JSON.stringify(plan)).not.toContain("Tess");
    expect(plan.noOwnerUnits).toEqual(["Unit 104"]);
  });

  it("copies a representative who manages billing, and marks a household with no email", () => {
    const i = input({ links: [...input().links, owner("tess", "u3", { member_type: "representative", can_manage_billing: true })] });
    expect(byMember(input(), "bo")).toMatchObject({ letterOnly: true, recipients: [] });
    expect(byMember(i, "bo").recipients.map((r) => r.email)).toEqual(["tess@example.test"]);
    expect(byMember(i, "bo").names).toBe("Bo Ruiz");
  });

  it("addresses the mailing address, else the home, else the community with the unit number", () => {
    const i = input({ members: [member("ana", "Ana", { mailing_address: { line1: "2650 NW 5th Ave", line2: "Apt 3", city: "Miami", state: "FL", zip: "33127" } }), member("bo", "Bo")], links: [owner("ana", "u1"), owner("bo", "u3")] });
    expect(byMember(i, "ana")).toMatchObject({ addressSource: "mailing", address: ["2650 NW 5th Ave, Apt 3", "Miami, FL 33127"] });
    expect(byMember(i, "bo")).toMatchObject({ addressSource: "community", address: ["1033 Lenox Ave, Unit 103", "Miami Beach, FL 33139"] });
    i.units = [{ id: "u3", unit_number: "103", address: { line1: "7 Side St", city: "Miami", state: "FL", zip: "33100" } }];
    expect(byMember(i, "bo")).toMatchObject({ addressSource: "unit", address: ["7 Side St", "Miami, FL 33100"] });
  });
});

describe("figures", () => {
  it("shows what is owed today and the first bill on two lines; to pay now is due within 30 days", () => {
    const ana = byMember(input(), "ana");
    expect(ana.owedTodayCents).toBe(160667);
    expect(ana.units[0]!.firstBill).toMatchObject({ cents: 53333, dueDate: "2027-01-01", postsOn: "2026-12-18" });
    expect(ana.toPayNowCents).toBe(160667 + 2 * 53333);
    const bill = launchBill(ana);
    expect(bill.owedToday).toBe("$1,606.67");
    expect(bill.firstBills.map((r) => r.amount)).toEqual(["$533.33", "$533.33"]);
    expect(bill.firstBills[0]!.text).toBe("January 2027 dues (1 of 3 for January–March 2027) · Unit 101 · due Jan 1, 2027");
    expect(bill.toPayNow).toBe("$2,673.33");
    expect(bill.duesWords).toEqual(["Your dues for each home: $1,600.00 a quarter, billed monthly: $533.33, $533.33, $533.34."]);
  });

  it("leaves a first bill more than 30 days out of to pay now", () => {
    const ana = byMember(input({ today: "2026-11-15" }), "ana");
    // The brought-forward balance, due Dec 1, is within 30 days; the Jan 1 dues are not.
    expect(ana.owedTodayCents).toBe(0);
    expect(ana.toPayNowCents).toBe(160667);
    expect(launchBill(ana).later).toHaveLength(2);
    expect(launchBill(ana).firstBills).toHaveLength(2);
  });

  it("equals the pay quote for what is posted, with held credit taken off", () => {
    for (const credit of [0, 20000, 60000]) {
      const i = input({ schedules: [], credit: new Map([["ana", credit]]) });
      const ana = byMember(i, "ana");
      const q = quoteOf(i, ["c1", "c2"], credit);
      expect(ana.toPayNowCents).toBe(q.subtotalCents);
      expect(ana.payNowChargeIds.sort()).toEqual(q.lines.map((l) => l.chargeId).sort());
    }
  });

  it("uses the posted bill once it exists, and does not count it twice", () => {
    const posted = charge("d1", "ana", "u1", "533.33", "2027-01-01", { source: "schedule", source_id: "dues", request_type: "monthly_dues", period_start: "2027-01-01", metadata: {} });
    const i = input({ charges: [...input().charges, posted], scheduleCharges: [posted] });
    const unit = byMember(i, "ana").units[0]!;
    expect(unit.firstBill).toMatchObject({ cents: 53333, chargeIds: ["d1"], postsOn: null });
    expect(byMember(i, "ana").toPayNowCents).toBe(byMember(input(), "ana").toPayNowCents);
  });

  it("does not ask again for a payment on its way", () => {
    const i = input({ schedules: [], pending: [{ member: "ana", status: "pending", metadata: { charge_ids: "c1" }, payment_request: "c1" }] });
    const ana = byMember(i, "ana");
    expect(ana.onItsWayCents).toBe(53333);
    expect(ana.toPayNowCents).toBe(107334);
    expect(launchBill(ana).notes).toContain("$533.33 is already on its way and is not included.");
  });

  it("says when nothing is owed, and names the first bill", () => {
    const bo = byMember(input(), "bo");
    expect(launchBill(bo)).toMatchObject({ nothingWords: "Nothing is owed today. Your first bill, $533.33, is due Jan 1, 2027.", owedToday: null, toPayNow: null, firstBills: [] });
    const none = byMember(input({ schedules: [] }), "bo");
    expect(launchBill(none).nothingWords).toBe("Nothing is owed today.");
  });

  it("says a credit goes toward the next bills when no amounts are listed", () => {
    const bo = byMember(input({ schedules: [] }), "bo");
    expect(launchBill({ ...bo, creditCents: 46500 }).notes).toContain("Your credit of $465.00 goes toward your next bills.");
    const ana = byMember(input(), "ana");
    expect(launchBill({ ...ana, creditCents: 2000 }).notes).toContain("Your credit of $20.00 is taken off these amounts.");
  });
});

describe("codes and checks", () => {
  const facts = { linksOn: true, org: { stripe_connect_account_id: "acct", connect_charges_enabled: true, modules: {} }, quickbooksLeads: false };

  it("says why a household gets no code", () => {
    expect(noCodeReason({ ...facts, linksOn: false }, "active")).toBe("Paying from a link is off for HOA Connect");
    expect(noCodeReason({ ...facts, org: { ...facts.org, connect_charges_enabled: false } }, "active")).toBe("Payouts aren't set up yet");
    expect(noCodeReason(facts, "inactive")).toBe("This owner isn't active");
  });

  it("names the household with no code, homes with no dues, and links about to stop", () => {
    const plan = planLaunch(input({ schedules: [] }));
    const checks = launchChecks(plan, { asOf: "2026-12-18", noCode: [{ memberId: "bo", why: "This owner isn't active" }], linkExpiry: new Map([["ana", "2027-01-20"]]) });
    const of = (id: string) => checks.find((c) => c.id === id);
    expect(of("no_code")?.items).toEqual(["Unit 103 (Bo Ruiz): This owner isn't active"]);
    expect(of("no_dues")?.items).toEqual(["No dues set up for Unit 103"]);
    expect(of("no_owner")?.items).toEqual(["Unit 104"]);
    expect(of("links_expiring")?.items).toEqual(["Unit 101, Unit 102 (Ana Ruiz and Luis Ruiz): works until Jan 20, 2027"]);
    expect(of("letter_only")?.title).toBe("1 household gets a letter only (no email)");
  });
});

describe("the words", () => {
  it("says the community's fees, or none", () => {
    expect(feeWords(DEFAULT_FEE_SETTINGS, "GA")).toBe("pay by bank ($3.00, up to $5.00 on payments over $372) or card (3%)");
    // Florida bans a fee on a credit card, and card rules ban one on a debit card.
    expect(feeWords(DEFAULT_FEE_SETTINGS, "FL")).toBe("pay by bank ($3.00, up to $5.00 on payments over $372) or card (no fee)");
    // Connecticut bans a bank fee too.
    expect(feeWords(DEFAULT_FEE_SETTINGS, "CT")).toBe("pay by bank transfer or card. No fee");
    expect(feeWords({ ...DEFAULT_FEE_SETTINGS, payer: "community" }, "FL")).toBe("pay by bank transfer or card. No fee");
  });

  it("escapes the board's words in the email, and has no button without a link", () => {
    const ana = byMember(input(), "ana");
    const out = renderLaunchEmail({
      community: "A & B <HOA>", accent: "#336699", subject: "Pay", intro: "<script>x</script>", signOff: "The Board", greeting: ana.greeting, bill: launchBill(ana),
      link: null, feeWords: "pay", checkWords: "Mail a check.", footerHtml: "",
    });
    expect(out.html).toContain("A &amp; B &lt;HOA&gt;");
    expect(out.html).not.toContain("<script>");
    expect(out.html).not.toContain("See Your Bill and Pay");
    expect(out.html).toContain("$2,673.33");
    // The bills ahead under their own heading, after Owed today.
    expect(out.html.indexOf("Bills coming due")).toBeGreaterThan(out.html.indexOf("Owed today"));
  });
});
