// Apple Pay and Google Pay hosts on each connected account
// (docs/spec-payments-owner.md §3.4).
import { describe, it, expect, vi } from "vitest";
import { registerWalletDomains, testModeKeyOrRefuse, walletHost, walletHostsFor } from "#core/server/utils/wallet-domains";

const stripeWith = (have: string[]) => ({
  paymentMethodDomains: {
    list: vi.fn(async () => ({ data: have.map((d, i) => ({ id: `pmd_${i}`, domain_name: d })), has_more: false })),
    create: vi.fn(async (p: any) => ({ id: "pmd_new", domain_name: p.domain_name })),
  },
});

describe("registerWalletDomains", () => {
  it("registers the missing hosts only, on the connected account", async () => {
    const stripe = stripeWith(["app.hoaconnect.test"]);
    const r = await registerWalletDomains(stripe as any, "acct_1", ["https://app.hoaconnect.test/x", "oakcourt.org"]);
    expect(r).toEqual({ accountId: "acct_1", present: ["app.hoaconnect.test"], created: ["oakcourt.org"] });
    expect(stripe.paymentMethodDomains.list).toHaveBeenCalledWith({ limit: 100 }, { stripeAccount: "acct_1" });
    expect(stripe.paymentMethodDomains.create).toHaveBeenCalledTimes(1);
    expect(stripe.paymentMethodDomains.create).toHaveBeenCalledWith(
      { domain_name: "oakcourt.org", enabled: true },
      { stripeAccount: "acct_1", idempotencyKey: "pmd:acct_1:oakcourt.org" },
    );
  });

  it("a dry run creates nothing", async () => {
    const stripe = stripeWith([]);
    const r = await registerWalletDomains(stripe as any, "acct_1", ["oakcourt.org"], { dryRun: true });
    expect(r.created).toEqual(["oakcourt.org"]);
    expect(stripe.paymentMethodDomains.create).not.toHaveBeenCalled();
  });

  it("never registers localhost or an address", () => {
    expect(walletHost("http://localhost:3000")).toBeNull();
    expect(walletHost("127.0.0.1")).toBeNull();
    expect(walletHost("https://App.HOAconnect.test:443/path")).toBe("app.hoaconnect.test");
    expect(walletHostsFor("http://localhost:3000", { custom_domain: "oakcourt.org", domain_verified: true })).toEqual(["oakcourt.org"]);
    expect(walletHostsFor("https://app.x.com", { custom_domain: "oakcourt.org", domain_verified: false })).toEqual(["app.x.com"]);
  });
});

describe("the script's key", () => {
  it("refuses a live key", () => {
    expect(() => testModeKeyOrRefuse("sk_live_abc")).toThrow(/live Stripe key/);
    expect(() => testModeKeyOrRefuse("rk_live_abc")).toThrow(/live Stripe key/);
  });
  it("refuses anything not plainly a test key, and no key", () => {
    expect(() => testModeKeyOrRefuse("abc")).toThrow(/not a Stripe test key/);
    expect(() => testModeKeyOrRefuse("")).toThrow(/STRIPE_SECRET_KEY_TEST/);
  });
  it("takes a test key", () => {
    expect(testModeKeyOrRefuse(" sk_test_abc ")).toBe("sk_test_abc");
  });
});
