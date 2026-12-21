/**
 * QUICKBOOKS_PUSH=1 before Q.1's fields exist (docs/spec-quickbooks-push.md §2,
 * §6): Directus answers 403 for a named unknown field, so the lock's read of
 * `offline_recorder`, `push_from`, `push_state` fails. That must fall back to
 * today's lead lock, never to "no lock": a community where QuickBooks bills
 * (setup C) keeps refusing app charges.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: Record<string, any>) => ({ op: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: unknown) => ({ op: "updateItem", collection, id, data }),
}));

const ORG = "org-1";
const PUSH_FIELDS = ["offline_recorder", "push_from", "push_state", "tracking", "active_key"];
const forbidden = () => Object.assign(new Error("Forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
const leading = [{ id: "link-1", organization: ORG, mode: "quickbooks_leads", status: "live" }];

/** A Directus with `quickbooks_links` but none of the push fields. */
function linksWithoutPushFields(fields: readonly string[]): void {
  if (fields.some((f) => PUSH_FIELDS.includes(f))) throw forbidden();
}

let lock: typeof import("#core/server/utils/quickbooks");
const readsOf: string[][] = [];

beforeEach(async () => {
  process.env.QUICKBOOKS_PUSH = "1";
  readsOf.length = 0;
  vi.stubGlobal("createError", (o: Record<string, any>) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: { collection: string; query: Record<string, any> }) => {
      const fields = (op.query.fields ?? []) as string[];
      readsOf.push(fields);
      if (op.collection === "quickbooks_links") {
        linksWithoutPushFields(fields);
        return leading.map((l) => Object.fromEntries(fields.map((f) => [f, (l as Record<string, unknown>)[f]])));
      }
      return [];
    },
  }));
  lock = await import("#core/server/utils/quickbooks");
  lock.resetAccountingLeadCache();
});
afterEach(() => {
  delete process.env.QUICKBOOKS_PUSH;
  delete process.env.PAYMENT_OPTIONS;
  vi.unstubAllGlobals();
});

/** A route's batch: `quickbooks_links` specs fail as Directus would. */
const batch = vi.fn(async (specs: Record<string, any>) => {
  const out: Record<string, any[]> = {};
  for (const [k, s] of Object.entries(specs)) {
    if (s.collection === "quickbooks_links") {
      linksWithoutPushFields(s.fields ?? []);
      out[k] = leading.map((l) => ({ ...l }));
    } else out[k] = [`${k}-row`];
  }
  return out;
});

describe("QUICKBOOKS_PUSH=1 before the push fields exist", () => {
  it("readBatchWithOwners keeps today's lead lock: every kind is QuickBooks' while it leads", async () => {
    for (const options of ["0", "1"]) {
      process.env.PAYMENT_OPTIONS = options;
      lock.resetAccountingLeadCache();
      const r = await lock.readBatchWithOwners(batch, { a: { collection: "a" } }, ORG);
      expect(r.read).toEqual({ a: ["a-row"] });
      expect(r.lead).toBe(true);
      expect(r.owners.charge).toBe("quickbooks");
      expect(() => lock.refuseNotOurs(r.owners.charge, "charge")).toThrow(lock.QUICKBOOKS_LEADS_TEXT);
      // The statement view still knows QuickBooks bills.
      expect(lock.ownerViewOf(r)).toMatchObject({ mode: "quickbooks_leads" });
    }
  });

  it("ownersFor and requireOurs keep refusing, and the remembered miss does not open the plain lead lock", async () => {
    const r = await lock.ownersFor(ORG);
    expect(r.owners.charge).toBe("quickbooks");
    await expect(lock.requireOurs(ORG, "charge")).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    expect(await lock.accountingLead(ORG)).toBe(true);
    // The second ask names no push field.
    readsOf.length = 0;
    await lock.ownersFor(ORG);
    expect(readsOf.flat().some((f) => PUSH_FIELDS.includes(f))).toBe(false);
  });
});
