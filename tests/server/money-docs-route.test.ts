// /money-docs/… (2.6): an email's receipt or year-end link. Signed out → sign-in,
// which comes back; signed in → the PDF route. Anything else is a 404.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { isMoneyDocPath, moneyDocApiPath } from "#core/shared/domains/redirects";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: { statusCode: number }) => Object.assign(new Error("x"), e));
vi.stubGlobal("sendRedirect", (_e: unknown, to: string, code: number) => ({ to, code }));
let url: string;
let user: unknown;
vi.stubGlobal("getRequestURL", () => new URL(url, "https://app.test"));
vi.stubGlobal("getUserSession", async () => ({ user }));
const route = (await import("#core/server/routes/money-docs/[...path].get")).default as (e: any) => Promise<any>;

beforeEach(() => {
  user = { id: "u" };
});

describe("money-docs", () => {
  it("a signed-in reader goes to the receipt PDF", async () => {
    url = "/money-docs/receipt/tx-1?org=org-1";
    expect(await route({})).toEqual({ to: "/api/org/money/receipts/tx-1.pdf?orgId=org-1", code: 302 });
  });

  it("and to the year-end statement", async () => {
    url = "/money-docs/year-end/2026?org=org-1";
    expect(await route({})).toEqual({ to: "/api/org/money/statements/year-end.pdf?orgId=org-1&year=2026", code: 302 });
  });

  it("a signed-out reader signs in first and comes back", async () => {
    user = null;
    url = "/money-docs/receipt/tx-1?org=org-1";
    expect(await route({})).toEqual({ to: `/auth/login?redirect=${encodeURIComponent("/money-docs/receipt/tx-1?org=org-1")}`, code: 302 });
  });

  it("anything else is not found", async () => {
    for (const bad of ["/money-docs/receipt/tx-1", "/money-docs/other/x?org=o", "/money-docs/receipt/a/b?org=o", "/money-docs/year-end/26?org=o", "/money-docs/receipt/tx?org=o&next=//evil"]) {
      url = bad;
      await expect(route({})).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("sign-in follows only these shapes", () => {
    expect(isMoneyDocPath("/money-docs/receipt/tx-1?org=org-1")).toBe(true);
    expect(isMoneyDocPath("https://evil.test/money-docs/receipt/tx-1?org=o")).toBe(false);
    expect(isMoneyDocPath("//evil.test/money-docs/receipt/tx-1?org=o")).toBe(false);
    expect(moneyDocApiPath("/files/x")).toBeNull();
  });
});
