/** Who owns each kind of record (core/shared/quickbooks/owners.ts; docs/spec-quickbooks-push.md §6). */
import { describe, expect, it } from "vitest";
import { ownersOf, RECORD_KINDS, type OwnerLink, type PaymentSetup } from "#core/shared/quickbooks/owners";

const B = (offline_recorder: "app" | "bookkeeper", status = "live"): OwnerLink => ({ mode: "app_leads", status, offline_recorder });
const C = (offline_recorder: "app" | "bookkeeper", status = "live"): OwnerLink => ({ mode: "quickbooks_leads", status, offline_recorder });

const row = (charge: string, credit: string, online: string, offline: string, fund: string) => ({
  charge,
  credit,
  online_payment: online,
  offline_payment: offline,
  fund,
});

describe("ownersOf: the §6 table, every cell", () => {
  const cases: Array<[string, PaymentSetup | null, OwnerLink | null, ReturnType<typeof row>]> = [
    ["A: no link", "hoa_connect", null, row("app", "app", "app", "app", "app")],
    ["B before connecting", "quickbooks_app_bills", null, row("app", "app", "app", "app", "app")],
    ["C before connecting", "quickbooks_bookkeeper_bills", null, row("app", "app", "app", "app", "app")],
    ["B, HOA Connect records", "quickbooks_app_bills", B("app"), row("app", "app", "app", "app", "app")],
    ["B, the bookkeeper records", "quickbooks_app_bills", B("bookkeeper"), row("app", "app", "app", "quickbooks", "app")],
    ["C, HOA Connect records", "quickbooks_bookkeeper_bills", C("app"), row("quickbooks", "quickbooks", "app", "app", "app")],
    ["C, the bookkeeper records", "quickbooks_bookkeeper_bills", C("bookkeeper"), row("quickbooks", "quickbooks", "app", "quickbooks", "app")],
    ["D", "other_system", null, row("other_system", "other_system", "other_system", "other_system", "app")],
    ["D with an old link left", "other_system", C("app"), row("other_system", "other_system", "other_system", "other_system", "app")],
  ];
  for (const [name, setup, link, want] of cases) {
    it(name, () => {
      const got = ownersOf({ setup, link });
      for (const k of RECORD_KINDS) expect(got[k], `${name}: ${k}`).toBe(want[k]);
    });
  }

  it("a frozen link: every record is the app's", () => {
    expect(ownersOf({ setup: "quickbooks_bookkeeper_bills", link: C("bookkeeper", "frozen") })).toEqual(row("app", "app", "app", "app", "app"));
    expect(ownersOf({ setup: "quickbooks_app_bills", link: B("bookkeeper", "frozen") })).toEqual(row("app", "app", "app", "app", "app"));
  });

  it("a confirming link: every record is the app's (nothing is copied yet)", () => {
    expect(ownersOf({ setup: "quickbooks_bookkeeper_bills", link: C("bookkeeper", "confirming") })).toEqual(row("app", "app", "app", "app", "app"));
  });

  it("flag off: no setup read, today's link (no offline_recorder) is C with HOA Connect recording", () => {
    const today: OwnerLink = { mode: "quickbooks_leads", status: "live" };
    expect(ownersOf({ setup: null, link: today })).toEqual(row("quickbooks", "quickbooks", "app", "app", "app"));
    expect(ownersOf({ setup: null, link: { ...today, status: "backfilling" } }).charge).toBe("quickbooks");
    expect(ownersOf({ setup: null, link: { ...today, status: "failing" } }).charge).toBe("quickbooks");
  });
});
