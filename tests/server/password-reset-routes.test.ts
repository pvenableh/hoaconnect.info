/**
 * Password reset routes. What these pin:
 *
 *   · a reset request answers the same whether Directus accepted it or
 *     refused it (4xx), but an outage is a 503, not "check your inbox";
 *   · a bad address never reaches Directus, and repeats are limited;
 *   · a used or expired token says what to do next.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

let directusError: any;
let directusResult: any;
let sent: any[];
let body: any;
let appUrl: string;

vi.mock("@directus/sdk", () => ({
  rest: () => ({}),
  passwordRequest: (email: string, url: string) => ({ email, url }),
  passwordReset: (token: string, password: string) => ({ token, password }),
  createDirectus: () => ({
    with: () => ({
      request: async (op: any) => {
        sent.push(op);
        if (directusError) throw directusError;
        return directusResult;
      },
    }),
  }),
}));

const refused = (status: number, code: string) => ({ response: { status }, errors: [{ message: code, extensions: { code } }] });

beforeEach(() => {
  directusError = null;
  directusResult = null;
  appUrl = "https://app.test/";
  sent = [];
  vi.resetModules();
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getRequestHeader", () => undefined);
  vi.stubGlobal("useRuntimeConfig", () => ({ directus: { url: "http://d" }, public: { appUrl } }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const event = { node: { req: { socket: { remoteAddress: "1.2.3.4" } } } } as any;
const requestRoute = async () => (await import("#core/server/api/directus/users/password-reset-request.post")).default as any;
const resetRoute = async () => (await import("#core/server/api/directus/users/password-reset.post")).default as any;

describe("password reset request", () => {
  it("sends the configured reset URL", async () => {
    body = { email: " a@b.co " };
    await expect((await requestRoute())(event)).resolves.toMatchObject({ success: true });
    expect(sent).toEqual([{ email: "a@b.co", url: "https://app.test/auth/reset-password" }]);
  });

  it("never mails an http link for a real domain", async () => {
    appUrl = "http://www.app.test";
    body = { email: "a@b.co" };
    await (await requestRoute())(event);
    expect(sent[0].url).toBe("https://www.app.test/auth/reset-password");
  });

  it("stays neutral when Directus refuses", async () => {
    body = { email: "a@b.co" };
    directusError = refused(400, "INVALID_PAYLOAD");
    await expect((await requestRoute())(event)).resolves.toMatchObject({ success: true });
  });

  it("reports an outage", async () => {
    body = { email: "a@b.co" };
    directusError = { response: { status: 502 } };
    await expect((await requestRoute())(event)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("reports a proxy error page the SDK resolves with", async () => {
    body = { email: "a@b.co" };
    directusResult = new Response("bad gateway", { status: 502 });
    await expect((await requestRoute())(event)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("rejects a bad address without calling Directus", async () => {
    body = { email: "nope" };
    await expect((await requestRoute())(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(sent).toHaveLength(0);
  });

  it("limits repeats for one address", async () => {
    body = { email: "a@b.co" };
    const route = await requestRoute();
    for (let i = 0; i < 5; i++) await route(event);
    await expect(route(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(sent).toHaveLength(5);
  });
});

describe("password reset", () => {
  it("does not report success for a proxy error page", async () => {
    body = { token: "x", password: "Password1" };
    directusResult = new Response("bad gateway", { status: 502 });
    await expect((await resetRoute())(event)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("explains a dead link", async () => {
    body = { token: "x", password: "Password1" };
    directusError = refused(403, "INVALID_TOKEN");
    await expect((await resetRoute())(event)).rejects.toMatchObject({
      statusCode: 400,
      message: "This reset link is invalid or has expired. Request a new one.",
    });
  });

  it("reports an outage", async () => {
    body = { token: "x", password: "Password1" };
    directusError = { response: { status: 502 } };
    await expect((await resetRoute())(event)).rejects.toMatchObject({ statusCode: 503 });
  });
});
