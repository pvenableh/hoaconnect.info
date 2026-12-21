import { describe, it, expect } from "vitest";
import {
  cleanUrl, defaultOptions, liveMethods, methodProblems, paymentOptionsOf, presetFor, sanitizePaymentOptions, setupFromAnswers, setupOf, PAY_METHODS,
} from "#core/shared/payments/options";

const account = (over = {}) => ({ id: "a", is_default: true, status: "active", zelle_address: "dues@x.test", check_payee: "Lenox", check_address: "1 Main St", ...over });
const input = (methods: Record<string, boolean>, over: Record<string, unknown> = {}) => ({
  options: { ...defaultOptions(), methods: { ...defaultOptions().methods, ...methods } },
  payTo: [account()],
  funds: [{ id: "op", name: "Operating" }],
  onlineReady: true,
  quickbooksPayments: null as boolean | null,
  ...over,
});

describe("payment options", () => {
  it("null options keep today's behaviour", () => {
    expect(paymentOptionsOf({}).methods).toEqual({ zelle: false, check: false, bill_pay: false, online: true, quickbooks_link: false, external: false });
    expect(paymentOptionsOf({}).offline_recorder).toBe("app");
    expect(setupOf({})).toEqual({ setup: "hoa_connect", chosen: false });
  });

  it("picks each setup from the answers", () => {
    const setup = (books: any, bills: any) => setupFromAnswers({ books, bills, paysToday: [] });
    expect(setup("hoa_connect", "bookkeeper")).toBe("hoa_connect");
    expect(setup("quickbooks", "hoa_connect")).toBe("quickbooks_app_bills");
    expect(setup("quickbooks", "bookkeeper")).toBe("quickbooks_bookkeeper_bills");
    expect(setup("other", "hoa_connect")).toBe("other_system");
    expect(setup("quickbooks", "other")).toBe("other_system");
  });

  it("presets each setup, and never stays never whatever they pay with today", () => {
    const on = (s: any, today: any[] = []) => PAY_METHODS.filter((k) => presetFor(s, today).methods[k]);
    expect(on("hoa_connect")).toEqual(["zelle", "check", "online"]);
    expect(on("quickbooks_app_bills")).toEqual(["zelle", "check", "online"]);
    expect(on("quickbooks_bookkeeper_bills")).toEqual(["zelle", "check", "quickbooks_link"]);
    expect(on("other_system")).toEqual(["external"]);
    expect(on("hoa_connect", ["quickbooks_link", "bill_pay"])).toEqual(["zelle", "check", "bill_pay", "online"]);
    expect(on("other_system", ["online", "quickbooks_link", "zelle"])).toEqual(["zelle", "external"]);
  });

  it("says what is missing, and only complete methods are live", () => {
    const i = input({ zelle: true, check: true, online: true, quickbooks_link: true, external: true }, { payTo: [], onlineReady: false });
    expect(methodProblems(i)).toEqual({
      zelle: "Add a Zelle address.",
      check: "Add who checks are made out to and an address or a drop box.",
      online: "Connect payouts first.",
      quickbooks_link: "Connect QuickBooks and turn on QuickBooks Payments there.",
      external: "Add a link or instructions.",
    });
    expect(liveMethods(i)).toEqual([]);
    expect(liveMethods(input({ zelle: true, check: true }))).toEqual(["zelle", "check", "online"]);
    expect(liveMethods(input({ check: true }, { payTo: [account({ check_address: null, check_dropbox: "Front desk" })] }))).toContain("check");
  });

  it("names the fund whose account lacks Zelle", () => {
    const i = input({ zelle: true }, {
      payTo: [account(), account({ id: "b", is_default: false, zelle_address: null })],
      funds: [{ id: "op", name: "Operating" }, { id: "roof", name: "Roof assessment", pay_to: "b" }],
    });
    expect(methodProblems(i).zelle).toBe("Add a Zelle address for Roof assessment.");
  });

  it("takes only https links", () => {
    expect(cleanUrl("https://pay.example.test/x")).toBe("https://pay.example.test/x");
    expect(cleanUrl("http://pay.example.test")).toBeNull();
    expect(cleanUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizePaymentOptions({ external: { url: "http://x.test" } })).toEqual({ ok: false, error: "The link must start with https://." });
  });
});
