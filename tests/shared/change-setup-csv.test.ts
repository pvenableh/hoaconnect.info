/** Changing setup and the CSV files (docs/spec-payment-options.md §6.5, §6.6, §9). */
import { describe, it, expect } from "vitest";
import { changeBlockers, methodsAfter, planSetupChange, watermarkBefore, type ChangeHousehold, type ChangePlanInput } from "#core/shared/payments/change-setup";
import { INVOICES_PER_FILE, invoiceNo, invoicesCsv, paymentsCsv, safeCell, type ExportCharge } from "#core/shared/payments/csv-export";
import { dedupeKeyFor, parseLedgerCsv, readAmount, readDay } from "#core/shared/payments/csv-import";
import { presetFor } from "#core/shared/payments/options";

const house = (n: number, oursCents: number, theirsCents: number | null = null): ChangeHousehold => ({ memberId: `m${n}`, unitId: `u${n}`, label: `Unit ${n}`, name: "Ann", oursCents, theirsCents });
const input = (over: Partial<ChangePlanInput> = {}): ChangePlanInput => ({
  from: "hoa_connect",
  to: "other_system",
  start: "2026-02-01",
  today: "2026-02-01",
  households: [house(1, 35000), house(2, 0)],
  quickbooksLinked: false,
  activeAutopay: 0,
  methods: presetFor("hoa_connect", []).methods,
  ...over,
});

describe("planSetupChange", () => {
  it("writes nothing when the figures agree, so A to D and back keeps balances", () => {
    const away = planSetupChange(input());
    expect([away.charges, away.credits]).toEqual([[], []]);
    const back = planSetupChange(input({ from: "other_system", to: "hoa_connect", households: [house(1, 35000, 35000)] }));
    expect(back.rows[0]!.differenceCents).toBe(0);
  });

  it("charges what the other system says is more, and credits what is less", () => {
    const plan = planSetupChange(input({ from: "other_system", to: "hoa_connect", households: [house(1, 10000, 25000), house(2, 10000, 0)] }));
    expect(plan.charges.map((r) => [r.key, r.differenceCents])).toEqual([["u1", 15000]]);
    expect(plan.credits.map((r) => [r.key, r.differenceCents])).toEqual([["u2", -10000]]);
  });

  it("takes the admin's figure over either", () => {
    expect(planSetupChange(input({ confirmed: { u1: 30000 } })).rows[0]!.differenceCents).toBe(-5000);
  });

  it("says when it is too early, and what changes for members", () => {
    const plan = planSetupChange(input({ today: "2026-01-20" }));
    expect(plan.tooEarly).toBe(true);
    expect(plan.changes.join(" ")).toContain("Online payments stop.");
    expect(plan.changes.join(" ")).toContain("Billing stops here");
  });

  it("blocks a live QuickBooks link and autopay", () => {
    expect(changeBlockers(input({ from: "quickbooks_app_bills", to: "hoa_connect", quickbooksLinked: true }))[0]!.code).toBe("quickbooks_connected");
    expect(changeBlockers(input({ from: "quickbooks_app_bills", to: "quickbooks_bookkeeper_bills", quickbooksLinked: true }))[0]!.code).toBe("quickbooks_decides");
    expect(changeBlockers(input({ activeAutopay: 2 }))[0]!.code).toBe("autopay_active");
    expect(changeBlockers(input({ from: "quickbooks_app_bills", to: "quickbooks_bookkeeper_bills" }))).toEqual([]);
    // Bookkeeper billing turns online payment off: autopay would stop without a word.
    const toC = input({ from: "quickbooks_app_bills", to: "quickbooks_bookkeeper_bills", activeAutopay: 1, methods: presetFor("quickbooks_app_bills", []).methods });
    expect(changeBlockers(toC).map((b) => b.code)).toEqual(["autopay_active"]);
    expect(changeBlockers({ ...toC, to: "hoa_connect" })).toEqual([]);
  });

  it("keeps a method the community set itself", () => {
    const current = { ...presetFor("hoa_connect", []).methods, check: true, zelle: false };
    expect(methodsAfter("hoa_connect", "other_system", current)).toMatchObject({ online: false, external: true, zelle: false });
  });

  it("skips the periods before the start when billing comes back", () => {
    const s = { id: "s", cadence: "monthly", start_date: "2025-01-01", last_generated_period: "2025-10", status: "active" } as never;
    expect(watermarkBefore(s, "2026-02-01")).toBe("2026-01");
    expect(watermarkBefore({ ...(s as object), last_generated_period: "2026-05" } as never, "2026-02-01")).toBeNull();
  });
});

const charge = (n: number, over: Partial<ExportCharge> = {}): ExportCharge => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title: "February dues",
  requestType: "dues",
  status: "active",
  cents: 35000,
  createdOn: "2026-01-15T00:00:00Z",
  dueOn: "2026-02-01",
  customer: "4B Reyes",
  ...over,
});

describe("CSV out", () => {
  it("writes QuickBooks' invoice columns, 100 to a file", () => {
    const files = invoicesCsv(Array.from({ length: INVOICES_PER_FILE + 1 }, (_, i) => charge(i)));
    expect(files).toHaveLength(2);
    expect(files[0]!.split("\n")[0]).toBe("InvoiceNo,Customer,InvoiceDate,DueDate,Item,ItemDescription,ItemAmount");
    expect(files[0]!.split("\n")[1]).toBe(`${invoiceNo(charge(0).id)},4B Reyes,01/15/2026,02/01/2026,Dues,February dues,350.00`);
    expect(invoicesCsv([charge(1, { status: "canceled" })])).toEqual([]);
  });

  it("disarms formulas, not our amounts", () => {
    expect(safeCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(safeCell("@x,y")).toBe(`"'@x,y"`);
    expect(paymentsCsv([{ day: "2026-02-03", customer: "-Reyes", unit: "4B", cents: -500, method: "Check", reference: "+1", appliedTo: "Dues" }])).toContain("'-Reyes,4B,-5.00,Check,'+1,Dues");
  });
});

const units = [{ id: "u1", number: "4B" }, { id: "u2", number: "5A" }];
const parse = (text: string, kind: "balance" | "payment" = "balance") => parseLedgerCsv(text, { kind, units, today: "2026-02-10" });

describe("CSV in", () => {
  it("reads money and dates as spreadsheets write them", () => {
    expect([readAmount("$1,234.50"), readAmount("(50.00)"), readAmount("-50.00"), readAmount("abc")]).toEqual([123450, -5000, -5000, null]);
    expect([readDay("2/1/2026"), readDay("2026-02-01"), readDay("2026-13-01")]).toEqual(["2026-02-01", "2026-02-01", null]);
  });

  it("matches headers loosely and lists bad rows by line", () => {
    const res = parse('Apt,Amount Due,As Of\nUnit 4B,"$1,000.00",2/1/2026\n9Z,5,2/1/2026\n5A,x,2/1/2026\n5A,5,3/1/2026\n');
    expect(res.ok && res.rows.map((r) => [r.unitId, r.cents, r.day])).toEqual([["u1", 100000, "2026-02-01"]]);
    expect(res.ok && res.problems.map((p) => p.line)).toEqual([3, 4, 5]);
  });

  it("refuses two balances for one unit and keeps both payments apart", () => {
    const two = "unit,amount,date\n4B,5,2/1/2026\n4B,5,2/1/2026";
    const balances = parse(two);
    expect(balances.ok && balances.rows).toEqual([]);
    const payments = parse(two, "payment");
    expect(payments.ok && payments.rows.map((r) => dedupeKeyFor("o", "ext", "payment", r))).toEqual(["ext:o:payment:u1:2026-02-01:500::1", "ext:o:payment:u1:2026-02-01:500::2"]);
  });

  it("keeps every key and method within what external_ledger holds", () => {
    const uuid = "00000000-0000-4000-8000-000000000000";
    const res = parseLedgerCsv(`unit,amount,date,method,reference\n4B,5,2/1/2026,${"m".repeat(60)},${"r".repeat(120)}`, {
      kind: "payment",
      units: [{ id: uuid, number: "4B" }],
      today: "2026-02-10",
    });
    const row = res.ok ? res.rows[0]! : null;
    expect(row?.method).toHaveLength(40);
    // scripts/add-payment-options.ts: external_ledger.dedupe_key ≤ 255.
    expect(dedupeKeyFor(uuid, "ext", "payment", { ...row!, cents: 99_999_999_999 }).length).toBeLessThanOrEqual(255);
  });

  it("refuses a file over the limits or without the columns", () => {
    expect(parse("a,b\n1,2")).toMatchObject({ ok: false });
    expect(parse(`unit,amount,date\n${"4B,1,2/1/2026\n".repeat(1001)}`)).toMatchObject({ ok: false });
  });
});
