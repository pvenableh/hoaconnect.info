// POST /api/pay/resend — "Email Me a New Link" (docs/spec-pay-link.md §2.6, §4; S16).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { RESEND_HANDLE_VERSION, signPayToken } from "#core/shared/billing/pay-link-token";

const send = vi.fn();
vi.mock("#core/server/utils/transactional-email", () => ({ sendBrandedTransactionalEmail: (...a: unknown[]) => send(...a) }));
const issue = vi.fn();
vi.mock("#core/server/utils/pay-links", async (orig) => ({ ...(await orig<typeof import("#core/server/utils/pay-links")>()), issuePayLinks: (...a: unknown[]) => issue(...a) }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const { default: handler, RESEND_ANSWER } = (await import("#core/server/api/pay/resend.post")) as unknown as { default: (e: H3Event) => Promise<any>; RESEND_ANSWER: string };
const { resetPayLinkBudget } = await import("#core/server/utils/pay-links");

const KEY = Buffer.alloc(32, 7);
const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const LINK = "44444444-4444-4444-8444-444444444444";
const USER = "77777777-7777-4777-8777-777777777777";
const nowS = () => Math.floor(Date.now() / 1000);
const expiredToken = (days = 3) => signPayToken({ linkId: LINK, exp: nowS() - days * 86_400 }, KEY);
const event = {} as H3Event;

let body: any;
let headers: Record<string, string>;
let row: Record<string, any> | null;
let reads: number;
let limits: Map<string, number>;
let ip: string;

beforeEach(() => {
  vi.clearAllMocks();
  resetPayLinkBudget();
  headers = { "content-type": "application/json" };
  body = { handle: expiredToken() };
  reads = 0;
  limits = new Map();
  ip = "203.0.113.5";
  row = {
    id: LINK,
    expires_at: new Date((nowS() - 3 * 86_400) * 1000).toISOString(),
    revoked_at: null,
    organization: { id: ORG, name: "Oak Court HOA", is_demo: false, payments_test_mode: true },
    member: { id: MEMBER, status: "active", email: "roster@example.com", first_name: "Jane", user: { id: USER, email: "jane.user@example.com" } },
  };
  issue.mockImplementation(async () => new Map([[MEMBER, { memberId: MEMBER, linkId: "new-link", url: "https://app.test/pay/NEWTOKEN", shortUrl: "https://app.test/p/ABCDE-FGHJK", code: "ABCDE-FGHJK", expiresAt: "2027-02-11T00:00:00.000Z" }]]));
  send.mockResolvedValue(1);
  vi.stubGlobal("useRuntimeConfig", () => ({ payLinkSecret: KEY.toString("base64"), payLinkSecretPrevious: "", public: { appUrl: "https://app.test" } }));
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getRequestHeader", (_e: unknown, n: string) => headers[n.toLowerCase()]);
  vi.stubGlobal("getRequestURL", () => new URL("https://app.test/api/pay/resend"));
  vi.stubGlobal("setResponseHeaders", () => undefined);
  vi.stubGlobal("clientIp", () => ip);
  vi.stubGlobal("rateLimit", (key: string, max: number) => {
    const n = (limits.get(key) ?? 0) + 1;
    limits.set(key, n);
    return n <= max;
  });
  vi.stubGlobal("readItemsBatch", async () => (reads++, { link: row ? [row] : [] }));
});

describe("POST /api/pay/resend", () => {
  it("mints with source email and sends to the account's address only", async () => {
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
    expect(issue).toHaveBeenCalledWith(ORG, [MEMBER], "email", expect.any(Date));
    expect(send).toHaveBeenCalledTimes(1);
    const mail = send.mock.calls[0]![0];
    expect(mail.recipientUserIds).toEqual([USER]);
    expect(mail.recipientAddresses).toEqual([]);
    expect(mail.cta.href).toBe("https://app.test/pay/NEWTOKEN");
    expect(mail.subject).toContain("(test mode)");
    expect(mail.bodyHtml).toContain("ABCDE-FGHJK");
  });

  it("uses the roster address when the member has no account", async () => {
    row!.member.user = null;
    await handler(event);
    expect(send.mock.calls[0]![0]).toMatchObject({ recipientUserIds: [], recipientAddresses: [{ email: "roster@example.com", first_name: "Jane" }] });
  });

  it("never sends to an address in the body", async () => {
    body = { handle: expiredToken(), email: "attacker@example.com" };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(send).not.toHaveBeenCalled();
  });

  it("accepts the 15-minute code handle", async () => {
    body = { handle: signPayToken({ linkId: LINK, exp: nowS() + 600 }, KEY, RESEND_HANDLE_VERSION) };
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a forged handle is 404 invalid with no read, and spends the bad budget", async () => {
    body = { handle: signPayToken({ linkId: LINK, exp: nowS() - 60 }, Buffer.alloc(32, 9)) };
    for (let i = 0; i < 20; i++) await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(reads).toBe(0);
    body = { handle: expiredToken() };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
  });

  it.each([
    ["a link that still works", () => (body = { handle: signPayToken({ linkId: LINK, exp: nowS() + 86_400 }, KEY) })],
    ["an expired code handle", () => (body = { handle: signPayToken({ linkId: LINK, exp: nowS() - 1 }, KEY, RESEND_HANDLE_VERSION) })],
    ["a revoked link", () => (row!.revoked_at = new Date().toISOString())],
    ["a link expired over a year ago", () => (row!.expires_at = new Date(Date.now() - 400 * 86_400_000).toISOString())],
    ["a missing row", () => (row = null)],
    ["a demo community", () => (row!.organization.is_demo = true)],
    ["no address on file", () => ((row!.member.user = null), (row!.member.email = null))],
    ["a community that can't mint (switched off, Records, QuickBooks)", () => issue.mockResolvedValue(new Map([[MEMBER, null]]))],
  ])("%s: same answer, nothing sent", async (_name, arrange) => {
    arrange();
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
    expect(send).not.toHaveBeenCalled();
  });

  it("once an hour per link, three a day per household, ten an hour per IP", async () => {
    await handler(event);
    await handler(event);
    expect(send).toHaveBeenCalledTimes(1);
    expect(limits.get(`paylink-resend:${LINK}`)).toBe(2);

    limits = new Map([[`paylink-resend-hh:${MEMBER}`, 3]]);
    send.mockClear();
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
    expect(send).not.toHaveBeenCalled();

    limits = new Map([[`paylink-resend-ip:${ip}`, 10]]);
    reads = 0;
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
    expect(reads).toBe(0);
  });

  it("refuses a foreign origin and a non-JSON body", async () => {
    headers = { "content-type": "application/json", origin: "https://evil.example" };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    headers = { "content-type": "text/plain" };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(send).not.toHaveBeenCalled();
  });

  it("a failed send still gives the same answer", async () => {
    send.mockRejectedValue(new Error("sendgrid down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await handler(event)).toEqual({ message: RESEND_ANSWER });
  });
});
