// POST /api/domains/verify (2.6, spec-payments-owner §3.4): a verified custom
// domain is registered for Apple Pay and Google Pay on the community's
// connected account; a Stripe error never fails the verification.
import { describe, it, expect, vi, beforeEach } from "vitest";

const resolveTxt = vi.fn();
vi.mock("node:dns/promises", () => ({ resolveTxt: (...a: unknown[]) => resolveTxt(...a) }));
const registerWalletDomains = vi.fn();
vi.mock("#core/server/utils/wallet-domains", async (orig) => ({ ...(await orig<object>()), registerWalletDomains: (...a: unknown[]) => registerWalletDomains(...a) }));
vi.mock("#core/server/utils/stripe", () => ({ getStripeFor: async () => ({ stripe: { tag: "stripe" }, mode: "test" }) }));
vi.mock("#core/server/utils/host-resolver", () => ({ invalidateHostCache: () => {} }));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: { statusCode: number; message: string }) => Object.assign(new Error(e.message), e));
vi.stubGlobal("readBody", async () => ({ organizationId: "org-1" }));
vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: true }));
let org: Record<string, unknown>;
const updates: unknown[] = [];
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => (cmd?.__update ? (updates.push(cmd), {}) : org),
}));
vi.mock("@directus/sdk", () => ({ readItem: () => ({}), updateItem: (...a: unknown[]) => ({ __update: a }) }));

const route = (await import("#core/server/api/domains/verify.post")).default as (e: any) => Promise<any>;

beforeEach(() => {
  registerWalletDomains.mockReset();
  updates.length = 0;
  org = { id: "org-1", custom_domain: "Oakcourt.org", domain_config: { verification_token: "tok" }, stripe_connect_account_id: "acct_1", connect_charges_enabled: true };
  resolveTxt.mockResolvedValue([["hoaconnect-verify=tok"]]);
});

describe("domains/verify registers the wallet domain", () => {
  it("on the community's connected account, once verified", async () => {
    expect(await route({})).toEqual({ verified: true, domain: "Oakcourt.org" });
    expect(registerWalletDomains).toHaveBeenCalledWith({ tag: "stripe" }, "acct_1", ["oakcourt.org"]);
  });

  it("not before the record is found", async () => {
    resolveTxt.mockResolvedValue([]);
    expect((await route({})).verified).toBe(false);
    expect(registerWalletDomains).not.toHaveBeenCalled();
  });

  it("not for a community that does not take payments", async () => {
    org.connect_charges_enabled = false;
    await route({});
    expect(registerWalletDomains).not.toHaveBeenCalled();
  });

  it("a Stripe error leaves the domain verified", async () => {
    registerWalletDomains.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await route({})).verified).toBe(true);
    expect(updates).toHaveLength(1);
  });
});
