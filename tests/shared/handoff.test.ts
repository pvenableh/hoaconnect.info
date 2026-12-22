/** The two handoff sheets (docs/spec-guides.md §5). */
import { describe, expect, it } from "vitest";
import { boardSheet, bookkeeperSheet, type BoardInput, type BookkeeperInput } from "../../core/shared/guides/handoff";
import { defaultOptions } from "../../core/shared/payments/options";

const book: BookkeeperInput = {
  community: "Palm Court", date: "December 20, 2026", setup: "quickbooks_app_bills", recorder: "app",
  funds: [{ id: "f1", name: "Operating" }], tracking: null, map: [],
};
const board: BoardInput = {
  community: "Palm Court", date: "December 20, 2026", setup: "hoa_connect", chosen: false, options: defaultOptions(), feePayer: null,
  funds: [], lateFee: { enabled: false, kind: null, amount: null, percent: null }, interest: { enabled: false, rate: null }, startDate: null, law: null,
};
const text = (d: ReturnType<typeof boardSheet>) => JSON.stringify(d.tables);
const row = (d: ReturnType<typeof boardSheet>, first: string) => d.tables.flatMap((t) => t.body).find((r) => r[0] === first);

describe("for your bookkeeper", () => {
  it("says who makes what, by setup and recorder", () => {
    expect(row(bookkeeperSheet(book), "Bills")![1]).toBe("HOA Connect");
    expect(row(bookkeeperSheet(book), "Checks and cash")![1]).toBe("HOA Connect");
    expect(row(bookkeeperSheet({ ...book, recorder: "bookkeeper" }), "Checks and cash")![1]).toBe("QuickBooks");
    const c = bookkeeperSheet({ ...book, setup: "quickbooks_bookkeeper_bills" });
    expect(row(c, "Bills")![1]).toBe("QuickBooks");
    expect(text(c)).toContain("message on QuickBooks invoices");
    expect(text(c)).not.toContain("Bill owners in QuickBooks");
  });

  it("marks what is chosen Ready and the rest To create", () => {
    const d = bookkeeperSheet({ ...book, map: [{ role: "clearing", fundId: null, requestType: null, qboId: "9", qboName: "Stripe holding" }] });
    expect(row(d, "Stripe holding")!.at(-1)).toBe("Ready");
    expect(row(d, "Operating bank account")!.at(-1)).toBe("To create");
  });
});

describe("decisions for the board", () => {
  it("says Not decided where nothing is chosen", () => {
    const d = boardSheet(board);
    expect(row(d, "How the community takes payments")![1]).toBe("Not decided");
    expect(row(d, "Start date")![1]).toBe("Not decided");
    expect(text(d)).not.toContain("718");
  });

  it("answers from the settings and adds Florida's lines for its kind", () => {
    const d = boardSheet({
      ...board, chosen: true, feePayer: "payer", law: "fl_720",
      funds: [{ name: "Operating", account: "a" }, { name: "Reserve", account: "a" }],
      lateFee: { enabled: true, kind: "greater_of", amount: 25, percent: 5 }, interest: { enabled: true, rate: 18 },
    });
    expect(row(d, "Does each fund have its own bank account")![1]).toBe("No, some funds share one");
    expect(row(d, "Late fee and interest")![1]).toBe("Late fee: the greater of $25 or 5%; interest 18% a year");
    expect(text(d)).toContain("720.303(6)");
    expect(text(d)).not.toContain("718.116");
    expect(text(d)).toContain("attorney");
  });

  it("says who checks the month and does year end, for HOA Connect's own books only", () => {
    expect(row(boardSheet(board), "Who checks and signs off each month")![1]).toBe("Set under Who Can See the Books on Finances");
    expect(row(boardSheet(board), "Who does year end")![1]).toBe("Your accountant if you have one, otherwise the treasurer");
    const other = boardSheet({ ...board, setup: "quickbooks_app_bills", chosen: true, options: { ...defaultOptions(), offline_recorder: "bookkeeper" } });
    expect(row(other, "Who checks and signs off each month")).toBeUndefined();
    expect(row(other, "Who records Zelle and checks")![1]).toBe("Our bookkeeper");
  });

  it("carries nothing private", () => {
    const options = { ...defaultOptions(), external: { label: "Coastal", url: "https://pay.example.com", instructions: "Account 123456789" } };
    for (const d of [boardSheet({ ...board, options, setup: "other_system", chosen: true }), bookkeeperSheet(book)]) {
      expect(text(d)).not.toMatch(/123456789|pay\.example|@|\$\d+\.\d\d/);
    }
  });
});
