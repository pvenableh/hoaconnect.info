/**
 * POST /api/quickbooks/webhook and core/server/quickbooks/webhook.ts
 * (docs/spec-quickbooks.md §4, §5, §7): only a valid signature marks a link
 * dirty, and only `dirty_since` is touched.
 */
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: unknown) => ({ cmd: "read", collection, query }),
  updateItems: (collection: string, ids: unknown, data: unknown) => ({ cmd: "update", collection, ids, data }),
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const { verifyIntuitSignature, realmsOf } = await import("#core/server/quickbooks/webhook");
const handler = (await import("#core/server/api/quickbooks/webhook.post")).default as (e: H3Event) => Promise<any>;

const VERIFIER = "verifier-token-test";
const sign = (raw: string, key = VERIFIER) => createHmac("sha256", key).update(raw).digest("base64");
const classic = (...realms: string[]) => JSON.stringify({ eventNotifications: realms.map((realmId) => ({ realmId, dataChangeEvent: { entities: [] } })) });

let calls: any[];
let links: Array<{ id: string; qbo_realm: string; status: string; dirty_since: string | null }>;
let config: Record<string, unknown>;
let rawBody: Buffer | undefined;
let header: string | undefined;
let readError: unknown;

/** A tiny stand-in for the filter the route sends. */
function readLinks(query: any) {
  const parts = query.filter._and as any[];
  const realms: string[] = parts.find((p) => p.qbo_realm)?.qbo_realm._in ?? [];
  return links.filter((l) => realms.includes(l.qbo_realm) && l.status !== "frozen" && l.dirty_since === null);
}

beforeEach(() => {
  calls = [];
  links = [
    { id: "L1", qbo_realm: "111", status: "live", dirty_since: null },
    { id: "L2", qbo_realm: "222", status: "frozen", dirty_since: null },
    { id: "L3", qbo_realm: "333", status: "live", dirty_since: "2026-12-01T00:00:00.000Z" },
  ];
  config = { quickbooksWebhookVerifierToken: VERIFIER };
  rawBody = undefined;
  header = undefined;
  readError = null;
  vi.stubGlobal("useRuntimeConfig", () => config);
  vi.stubGlobal("readRawBody", async () => rawBody);
  vi.stubGlobal("getHeader", () => header);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      calls.push(cmd);
      if (cmd.cmd === "read") {
        if (readError) throw readError;
        return readLinks(cmd.query);
      }
      return [];
    },
  }));
});

const post = (body: string, sig: string | undefined) => {
  rawBody = Buffer.from(body);
  header = sig;
  return handler({} as H3Event);
};
const updates = () => calls.filter((c) => c.cmd === "update");

describe("verifyIntuitSignature", () => {
  const raw = Buffer.from(classic("111"));
  it("accepts the right signature", () => expect(verifyIntuitSignature(raw, sign(raw.toString()), VERIFIER)).toBe(true));
  it("refuses a wrong key, a changed body, a missing header", () => {
    expect(verifyIntuitSignature(raw, sign(raw.toString(), "other"), VERIFIER)).toBe(false);
    expect(verifyIntuitSignature(Buffer.from(classic("999")), sign(raw.toString()), VERIFIER)).toBe(false);
    expect(verifyIntuitSignature(raw, null, VERIFIER)).toBe(false);
    expect(verifyIntuitSignature(raw, "", VERIFIER)).toBe(false);
  });
  it("answers false, not a throw, for a length mismatch or junk", () => {
    expect(verifyIntuitSignature(raw, "abc", VERIFIER)).toBe(false);
    expect(verifyIntuitSignature(raw, "%%%not base64%%%", VERIFIER)).toBe(false);
    expect(verifyIntuitSignature(raw, sign(raw.toString()), "")).toBe(false);
  });
});

describe("realmsOf", () => {
  it("reads the classic shape and dedupes", () => expect(realmsOf(JSON.parse(classic("111", "222", "111")))).toEqual(["111", "222"]));
  it("reads the CloudEvents array", () => {
    expect(realmsOf([{ specversion: "1.0", intuitaccountid: "111" }, { intuitaccountid: "333" }, { intuitaccountid: "111" }])).toEqual(["111", "333"]);
  });
  it("ignores junk", () => {
    for (const j of [null, undefined, "x", 4, {}, [], [null, 3, "a", {}], { eventNotifications: "no" }, { eventNotifications: [null, {}, { realmId: "" }, { realmId: "a b" }, { realmId: { x: 1 } }] }]) {
      expect(realmsOf(j)).toEqual([]);
    }
  });
});

describe("POST quickbooks/webhook", () => {
  it("503 not_configured without a verifier, and touches nothing", async () => {
    config = { quickbooksWebhookVerifierToken: "" };
    const body = classic("111");
    await expect(post(body, sign(body))).rejects.toMatchObject({ statusCode: 503, message: "not_configured" });
    expect(calls).toEqual([]);
  });

  it("401 for a bad or missing signature, and nothing is marked", async () => {
    const body = classic("111");
    await expect(post(body, sign(body, "wrong"))).rejects.toMatchObject({ statusCode: 401 });
    await expect(post(body, undefined)).rejects.toMatchObject({ statusCode: 401 });
    await expect(post(body, sign(classic("999")))).rejects.toMatchObject({ statusCode: 401 });
    rawBody = undefined;
    header = sign(body);
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 401 });
    expect(calls).toEqual([]);
  });

  it("a valid signature marks the known link dirty, one read, one update, only dirty_since", async () => {
    const body = classic("111");
    await expect(post(body, sign(body))).resolves.toEqual({ ok: true });
    expect(calls.map((c) => c.cmd)).toEqual(["read", "update"]);
    expect(updates()[0].ids).toEqual(["L1"]);
    expect(Object.keys(updates()[0].data)).toEqual(["dirty_since"]);
    expect(Number.isNaN(Date.parse(updates()[0].data.dirty_since))).toBe(false);
  });

  it("batches many realms into one update; skips frozen and already-dirty links", async () => {
    links.push({ id: "L4", qbo_realm: "444", status: "failing", dirty_since: null });
    const body = classic("111", "222", "333", "444", "555");
    await post(body, sign(body));
    expect(calls.map((c) => c.cmd)).toEqual(["read", "update"]);
    expect(updates()[0].ids).toEqual(["L1", "L4"]);
    expect(calls[0].query.filter._and).toEqual(expect.arrayContaining([{ status: { _neq: "frozen" } }, { dirty_since: { _null: true } }]));
  });

  it("ignores an unknown realm: 200, no write", async () => {
    const body = classic("999");
    await expect(post(body, sign(body))).resolves.toEqual({ ok: true });
    expect(updates()).toEqual([]);
  });

  it("accepts the CloudEvents shape", async () => {
    const body = JSON.stringify([{ specversion: "1.0", intuitaccountid: "111", type: "qbo.invoice.updated.v1" }]);
    await post(body, sign(body));
    expect(updates()[0].ids).toEqual(["L1"]);
  });

  it("a signed body that is not JSON answers 200 and writes nothing", async () => {
    const body = "not json";
    await expect(post(body, sign(body))).resolves.toEqual({ ok: true });
    expect(calls).toEqual([]);
  });

  it("answers 200 and does nothing before the schema (403 from Directus); other errors throw", async () => {
    const body = classic("111");
    readError = { response: { status: 403 } };
    await expect(post(body, sign(body))).resolves.toEqual({ ok: true });
    expect(updates()).toEqual([]);
    readError = new Error("boom");
    await expect(post(body, sign(body))).rejects.toThrow("boom");
  });
});
