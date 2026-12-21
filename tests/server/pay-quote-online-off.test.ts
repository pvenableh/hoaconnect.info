/** Online payment switched off closes the quote, the one place intents and pay links start (spec-payment-options §5). */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
const options = (online: boolean) => ({ v: 1, methods: { zelle: true, check: false, bill_pay: false, online, quickbooks_link: false, external: false } });
let org: Record<string, unknown> = {};
vi.stubGlobal("readItemsBatch", async (specs: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(specs).map((k) => [k, k === "org" ? [org] : []])));

const { readPayContext } = await import("#core/server/utils/pay-quote");

afterEach(() => void delete process.env.PAYMENT_OPTIONS);

describe("readPayContext", () => {
  it("refuses 409 online_off with the flag on", async () => {
    process.env.PAYMENT_OPTIONS = "1";
    org = { id: "o", payment_options: options(false) };
    await expect(readPayContext("o", "m")).rejects.toMatchObject({ statusCode: 409, data: { reason: "online_off" } });
    org = { id: "o", payment_options: options(true) };
    await expect(readPayContext("o", "m")).resolves.toMatchObject({ charges: [] });
  });

  it("never looks while the flag is off", async () => {
    org = { id: "o", payment_options: options(false) };
    await expect(readPayContext("o", "m")).resolves.toMatchObject({ charges: [] });
  });
});
