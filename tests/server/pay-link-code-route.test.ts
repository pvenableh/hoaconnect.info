// GET /p/[code] (docs/spec-pay-link.md §2.3; §10 rows S2 and S14).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { formatPayCode, payCodeHash, payLinkCode, RESEND_HANDLE_VERSION, verifyPayToken } from "#core/shared/billing/pay-link-token";
import { resetPayLinkBudget } from "#core/server/utils/pay-links";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/routes/p/[code].get")).default as (e: H3Event) => Promise<any>;

const KEY = Buffer.alloc(32, 7);
const LINK = "44444444-4444-4444-8444-444444444444";
const CODE = payLinkCode(LINK, KEY);
const EXP = Math.floor(Date.now() / 1000) + 30 * 86_400;

let code: string;
let ip: string;
let row: Record<string, any> | null;
let reads: any[];
let limits: Map<string, number>;
const event = {} as H3Event;

beforeEach(() => {
  resetPayLinkBudget();
  code = formatPayCode(CODE).toLowerCase();
  ip = "203.0.113.5";
  reads = [];
  limits = new Map();
  row = { id: LINK, expires_at: new Date(EXP * 1000).toISOString(), revoked_at: null };
  vi.stubGlobal("useRuntimeConfig", () => ({ payLinkSecret: KEY.toString("base64"), public: { appUrl: "https://app.test" } }));
  vi.stubGlobal("getRouterParam", () => code);
  vi.stubGlobal("clientIp", () => ip);
  vi.stubGlobal("setResponseHeaders", () => undefined);
  vi.stubGlobal("sendRedirect", (_e: unknown, to: string, status: number) => ({ to, status }));
  vi.stubGlobal("rateLimit", (key: string, max: number) => {
    const n = (limits.get(key) ?? 0) + 1;
    limits.set(key, n);
    return n <= max;
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    reads.push(specs);
    const want: string[] = specs.link.filter.code_hash._in;
    return { link: row && want.includes(payCodeHash(CODE, KEY)) ? [row] : [] };
  });
});

describe("GET /p/[code]", () => {
  it("redirects a live code to its signed link, read by hash only", async () => {
    const res = await handler(event);
    expect(res.status).toBe(302);
    expect(res.to).toMatch(/^\/pay\/[A-Za-z0-9_-]{50}$/);
    expect(verifyPayToken(res.to.slice(5), [KEY], new Date())).toEqual({ linkId: LINK, exp: EXP });
    expect(JSON.stringify(reads)).not.toContain(CODE);
  });

  it("sends unknown and revoked codes to /pay/invalid alike", async () => {
    row = null;
    expect(await handler(event)).toEqual({ to: "/pay/invalid", status: 302 });
    row = { id: LINK, expires_at: new Date(EXP * 1000).toISOString(), revoked_at: "2026-12-01T00:00:00Z" };
    expect(await handler(event)).toEqual({ to: "/pay/invalid", status: 302 });
  });

  it("sends an expired code to /pay/expired with a short-lived resend handle", async () => {
    row!.expires_at = new Date(Date.now() - 86_400_000).toISOString();
    const res = await handler(event);
    expect(res.to).toMatch(/^\/pay\/expired\?l=[A-Za-z0-9_-]{50}$/);
    const handle = res.to.split("l=")[1];
    expect(verifyPayToken(handle, [KEY], new Date(), RESEND_HANDLE_VERSION)).toMatchObject({ linkId: LINK });
    expect(verifyPayToken(handle, [KEY], new Date())).toEqual({ error: "malformed" });
  });

  it("refuses a code of the wrong length with no read", async () => {
    code = "K7M2-QX9R";
    expect(await handler(event)).toEqual({ to: "/pay/invalid", status: 302 });
    expect(reads).toHaveLength(0);
  });

  it("limits lookups to 10 a minute per IP, before any read (S2)", async () => {
    for (let i = 0; i < 10; i++) await handler(event);
    reads = [];
    expect(await handler(event)).toEqual({ to: "/pay/invalid?wait=1", status: 302 });
    expect(reads).toHaveLength(0);
  });

  it("only ever redirects to /pay on this origin (S14)", async () => {
    for (const c of ["https://evil.example", "//evil.example", "../../x", formatPayCode(CODE)]) {
      code = c;
      ip = `198.51.100.${c.length}`;
      const res = await handler(event);
      expect(res.to).toMatch(/^\/pay\//);
    }
  });
});
