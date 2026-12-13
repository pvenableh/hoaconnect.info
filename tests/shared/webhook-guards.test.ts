// docs/spec-pay-link.md §7.2's table row by row, and §7.1's claim rules.
import { describe, it, expect } from "vitest";
import {
  accountRefusal,
  claimDecision,
  isDuesObject,
  ledgerReason,
  objectIdOf,
  pruneBefore,
  STALE_CLAIM_MS,
} from "#core/shared/billing/webhook-guards";

const ORG = "org-1";
const base = { eventAccount: "acct_A", via: "metadata" as const, orgId: ORG, orgAccount: "acct_A", duesObject: true };

describe("accountRefusal (§7.2)", () => {
  it("has account, names an org by metadata: allowed only from that org's account", () => {
    expect(accountRefusal(base)).toBeNull();
    expect(accountRefusal({ ...base, eventAccount: "acct_B" })).toBe("account_mismatch");
  });

  it("has account, names an org through the transaction (disputes): the same rule", () => {
    expect(accountRefusal({ ...base, via: "transaction", duesObject: false })).toBeNull();
    expect(accountRefusal({ ...base, via: "transaction", duesObject: false, eventAccount: "acct_B" })).toBe("account_mismatch");
  });

  it("an org with no connected account refuses every connected-account event that names it", () => {
    expect(accountRefusal({ ...base, orgAccount: null })).toBe("account_mismatch");
  });

  it("an organization_id with no org row refuses unknown_org", () => {
    expect(accountRefusal({ ...base, orgId: null, orgAccount: null })).toBe("unknown_org");
    expect(accountRefusal({ ...base, via: "transaction", orgId: null, orgAccount: null })).toBe("unknown_org");
  });

  it("has account, names no org (payouts, account.updated, no metadata of ours): allowed", () => {
    expect(accountRefusal({ eventAccount: "acct_A", via: "account", orgId: ORG, orgAccount: "acct_A", duesObject: false })).toBeNull();
    expect(accountRefusal({ eventAccount: "acct_X", via: "account", orgId: null, orgAccount: null, duesObject: false })).toBeNull();
    expect(accountRefusal({ eventAccount: "acct_X", via: "none", orgId: null, orgAccount: null, duesObject: false })).toBeNull();
  });

  it("no account (the platform's own events), a dues object: platform_dues", () => {
    expect(accountRefusal({ ...base, eventAccount: null })).toBe("platform_dues");
    expect(accountRefusal({ ...base, eventAccount: null, orgId: null, orgAccount: null })).toBe("platform_dues");
  });

  it("no account, not a dues object (AI credits, subscriptions, invoices, other products): allowed", () => {
    expect(accountRefusal({ eventAccount: null, via: "none", orgId: null, orgAccount: null, duesObject: false })).toBeNull();
    expect(accountRefusal({ eventAccount: null, via: "transaction", orgId: ORG, orgAccount: "acct_A", duesObject: false })).toBeNull();
  });
});

describe("isDuesObject", () => {
  const md = { organization_id: ORG };
  it("payment_intent.* and charge.* with an org, charge.refunded included", () => {
    for (const t of ["payment_intent.succeeded", "payment_intent.processing", "charge.succeeded", "charge.refunded", "charge.failed"]) {
      expect(isDuesObject(t, md)).toBe(true);
    }
  });
  it("not a dispute, not AI credits, not without an org, not other types", () => {
    expect(isDuesObject("charge.dispute.created", md)).toBe(false);
    expect(isDuesObject("payment_intent.succeeded", { ...md, kind: "ai_credits" })).toBe(false);
    expect(isDuesObject("payment_intent.succeeded", { organization_id: "" })).toBe(false);
    expect(isDuesObject("payment_intent.succeeded", null)).toBe(false);
    expect(isDuesObject("customer.subscription.updated", md)).toBe(false);
    expect(isDuesObject("payout.paid", md)).toBe(false);
  });
});

describe("claimDecision (§7.1 step 3)", () => {
  const now = new Date("2026-12-13T12:00:00.000Z");
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  it("finished events are duplicates", () => {
    for (const status of ["done", "refused", "ignored"]) expect(claimDecision({ status, received_at: ago(1000) }, now)).toBe("duplicate");
  });
  it("a claim under five minutes old is in flight; older is taken over", () => {
    expect(claimDecision({ status: "processing", received_at: ago(STALE_CLAIM_MS - 1) }, now)).toBe("in_flight");
    expect(claimDecision({ status: "processing", received_at: ago(STALE_CLAIM_MS) }, now)).toBe("take_over");
    expect(claimDecision({ status: "processing", received_at: null }, now)).toBe("take_over");
  });
  it("a failed claim is taken over", () => {
    expect(claimDecision({ status: "failed", received_at: ago(1000) }, now)).toBe("take_over");
  });
});

describe("ledger helpers", () => {
  it("reason is cut to 500 characters", () => {
    expect(ledgerReason("x".repeat(900))).toHaveLength(500);
    expect(ledgerReason(new Error("boom"))).toBe("Error: boom");
  });
  it("prunes rows older than 180 days", () => {
    expect(pruneBefore(new Date("2026-12-13T00:00:00.000Z"))).toBe("2026-06-16T00:00:00.000Z");
  });
  it("object ids", () => {
    expect(objectIdOf({ id: "pi_1" })).toBe("pi_1");
    expect(objectIdOf({})).toBeNull();
    expect(objectIdOf(null)).toBeNull();
  });
});
