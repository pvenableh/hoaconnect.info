import { describe, it, expect } from "vitest";
import { waysLines, waysToPay, sendWords, type WaysInput } from "#core/shared/payments/ways";
import { defaultOptions } from "#core/shared/payments/options";

const def = { id: "def", is_default: true, zelle_address: "dues@x.test", zelle_name: "Lenox Plaza Association" };
const roof = { id: "roof", zelle_address: "reserve@x.test", zelle_qr: "file-1" };
const base = (over: Partial<WaysInput> = {}): WaysInput => ({
  options: defaultOptions(),
  setup: "hoa_connect",
  live: ["zelle", "online"],
  charges: [{ id: "c1", title: "Dues", cents: 35_000, fundId: "op", unit: "4B" }],
  funds: [{ id: "op", name: "Dues and reserves" }, { id: "rf", name: "Roof assessment", pay_to: "roof" }],
  payTo: [def, roof],
  units: ["4B"],
  onlineUrl: "https://app.test/pay",
  feeWords: null,
  billUrl: "https://app.test/payments",
  instructions: null,
  openNotices: [],
  ...over,
});
const roofCharge = { id: "c2", title: "Roof", cents: 15_000, fundId: "rf", unit: "4B" };

describe("waysToPay", () => {
  it("one shared address is one group called Send to", () => {
    const w = waysToPay(base({ charges: [base().charges[0]!, { ...roofCharge, fundId: "op" }] }));
    expect(w.groups).toHaveLength(1);
    expect(w.groups[0]).toMatchObject({ label: "Send to", cents: 50_000 });
  });

  it("one per fund groups by where it is sent, and the cents sum to what is owed", () => {
    const w = waysToPay(base({ charges: [roofCharge, base().charges[0]!] }));
    expect(w.groups.map((g) => [g.label, g.cents, g.sends[0]!.address])).toEqual([
      ["Dues and reserves", 35_000, "dues@x.test"],
      ["Roof assessment", 15_000, "reserve@x.test"],
    ]);
    expect(w.groups.reduce((s, g) => s + g.cents, 0)).toBe(50_000);
    expect(w.groups[1]!.sends[0]!.qr).toEqual({ payToId: "roof" });
    expect(w.online?.cents).toBe(50_000);
  });

  it("shows no details with no account or nothing owed", () => {
    expect(waysToPay(base({ payTo: [] })).groups).toEqual([]);
    const none = waysToPay(base({ charges: [] }));
    expect(none).toMatchObject({ empty: true, groups: [], online: null });
  });

  it("puts free ways first and counts notices against their account", () => {
    const w = waysToPay(base({ openNotices: [{ payTo: "def", cents: 35_000 }] }));
    expect(w.order).toEqual(["groups", "online"]);
    expect(w.groups[0]!.sentCents).toBe(35_000);
  });

  it("setup D shows only the other system", () => {
    const options = { ...defaultOptions(), external: { label: "Coastal Management", url: "https://c.test", instructions: null } };
    const w = waysToPay(base({ setup: "other_system", live: ["external", "zelle"], options, instructions: "Call us." }));
    expect(w).toMatchObject({ groups: [], online: null, order: ["external"], other: "Call us.", empty: false });
  });

  it("notes Florida's order only with fees owed", () => {
    expect(waysToPay(base()).orderNote).toBeNull();
    expect(waysToPay(base({ floridaFeesOwed: true })).orderNote).toMatch(/interest and fees first/);
  });

  it("says the same words as text", () => {
    const w = waysToPay(base());
    expect(sendWords(w.groups[0]!.sends[0]!)).toBe("Zelle to dues@x.test (Lenox Plaza Association), memo “Unit 4B”");
    expect(waysLines(w)).toEqual(["Send $350.00:", "  Zelle to dues@x.test (Lenox Plaza Association), memo “Unit 4B”", "Online: https://app.test/pay"]);
  });
});
