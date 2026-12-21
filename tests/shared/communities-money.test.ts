/** Several communities (docs/spec-payment-options.md §7, §9). */
import { describe, it, expect } from "vitest";
import { communityRow, copySetup, DASH, quickbooksWords, type CommunityFacts, type CopyTarget } from "#core/shared/payments/communities";
import { presetFor } from "#core/shared/payments/options";

const from = { setup: "hoa_connect" as const, methods: presetFor("hoa_connect", ["check"]).methods, feePayer: "owner_card" as const, recorder: "app" as const };
const to = (over: Partial<CopyTarget> = {}): CopyTarget => ({
  setup: "hoa_connect",
  methods: presetFor("hoa_connect", []).methods,
  feePayer: "owner",
  recorder: "app",
  ownerCardOffered: true,
  settled: false,
  ...over,
});

describe("copySetup", () => {
  it("carries exactly the allowed keys, whatever the source holds", () => {
    const leaky = { ...from, payTo: ["secret"], external: { url: "x" }, instructions: "x", quickbooks: {} };
    expect(Object.keys(copySetup(leaky, to()).patch).sort()).toEqual(["convenience_fee_payer", "methods", "offline_recorder", "payment_setup"]);
  });

  it("leaves a settled community's setup alone and drops what Florida doesn't offer", () => {
    const { patch, left } = copySetup(from, to({ setup: "other_system", settled: true, ownerCardOffered: false }));
    expect(patch.payment_setup).toBeUndefined();
    expect(patch.convenience_fee_payer).toBe("owner");
    expect(patch.methods.online).toBe(false);
    expect(left).toContain("Add its payment site.");
  });

  it("asks only for what is not filled in there", () => {
    const all = { ...from, methods: { ...from.methods, zelle: true, check: true, online: true } };
    expect(copySetup(all, to({ settled: true })).left).toHaveLength(3);
    expect(copySetup(all, to({ settled: true, has: { zelle: true, check: true } })).left).toEqual(["Connect online payments there."]);
    expect(copySetup(all, to({ settled: true, setup: "quickbooks_app_bills", has: { zelle: true, check: true, online: true, quickbooks: true } })).left).toEqual([]);
  });
});

const facts = (over: Partial<CommunityFacts> = {}): CommunityFacts => ({
  id: "o",
  name: "Lenox",
  slug: "lenox",
  payments: true,
  access: { read: true, match: true },
  toMatch: 3,
  notices: { open: 2, stale: 1 },
  transfers: 0,
  quickbooks: null,
  ...over,
});

describe("communityRow", () => {
  it("counts, and says what is stale", () => {
    expect(communityRow(facts(), "2026-12-20")).toMatchObject({ toMatch: "3", notices: "2, 1 waiting over 10 days", transfers: "0", quickbooks: "Not used" });
  });

  it("shows a dash where the module or the right is missing, never a number", () => {
    expect(communityRow(facts({ payments: false }), "2026-12-20")).toMatchObject({ toMatch: DASH, notices: DASH, transfers: DASH, quickbooks: DASH });
    expect(communityRow(facts({ access: { read: true, match: false }, toMatch: null }), "2026-12-20")).toMatchObject({ toMatch: DASH, notices: DASH });
  });

  it("says how QuickBooks is doing", () => {
    expect(quickbooksWords({ status: "live", lastRunAt: "2026-12-20T19:10:00Z" }, "2026-12-20")).toBe("Up to date, 2:10 PM");
    expect(quickbooksWords({ status: "failing", lastRunAt: "2026-12-18T19:10:00Z" }, "2026-12-20")).toBe("Not updating since Dec 18");
  });
});
