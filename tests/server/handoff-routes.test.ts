/**
 * The handoff sheet routes: gates, and a real PDF for a test community in each
 * setup. HANDOFF_PREVIEWS=1 also writes them to docs/notes/handoff-previews/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoleContext } from "#core/shared/roles/role-context";
import { PAYMENT_SETUPS, defaultOptions, type PaymentSetup } from "#core/shared/payments/options";

vi.mock("@directus/sdk", () => ({ readItems: (collection: string) => ({ collection }), readAssetArrayBuffer: () => ({}) }));
vi.mock("#core/server/quickbooks/oauth", () => ({ readLinks: async () => [], currentLink: () => null }));
vi.mock("#core/server/utils/quickbooks", () => ({ quickbooksPushOn: () => false }));

let setup: PaymentSetup = "hoa_connect";
let role = emptyRoleContext("o1");
const headers: Record<string, string> = {};
const request = vi.fn(async (q: { collection: string }) =>
  q.collection === "finance_funds"
    ? [{ id: "f1", name: "Operating", pay_to: "p1" }, { id: "f2", name: "Reserve", pay_to: "p2" }]
    : [{
        id: "o1", name: "Palm Court", state: "FL", governing_law: "fl_718", payment_setup: setup, payment_options: defaultOptions(),
        convenience_fee_payer: "org", late_fee_enabled: true, late_fee_kind: "flat", late_fee_amount: 25, interest_enabled: true, interest_rate: 18,
        books_start_date: "2027-01-01",
      }],
);
const fail = (e: { statusCode: number; message?: string }) => Object.assign(new Error(e.message), e);
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", fail);
vi.stubGlobal("getQuery", () => ({ orgId: "o1" }));
vi.stubGlobal("requireUserSession", async () => ({}));
vi.stubGlobal("getRoleContextWith", async () => ({ context: role, allowed: true }));
vi.stubGlobal("requireModule", async () => {});
vi.stubGlobal("getTypedDirectus", () => ({ request }));
vi.stubGlobal("setHeader", (_: unknown, k: string, v: string) => (headers[k] = v));

process.env.PAYMENT_OPTIONS = "1";
type Handler = (e: unknown) => Promise<Buffer>;
const book = (await import("#core/server/api/org/money/handoff/bookkeeper.pdf.get")).default as unknown as Handler;
const board = (await import("#core/server/api/org/money/handoff/board.pdf.get")).default as unknown as Handler;

const admin = () => {
  role = emptyRoleContext("o1");
  role.hats.admin = true;
  role.areas.billing.canWork = true;
  role.areas.bookkeeper.canWork = true;
};
beforeEach(() => {
  setup = "quickbooks_app_bills";
  admin();
});

const save = (name: string, pdf: Buffer) => {
  if (process.env.HANDOFF_PREVIEWS !== "1") return;
  mkdirSync("docs/notes/handoff-previews", { recursive: true });
  writeFileSync(`docs/notes/handoff-previews/${name}`, pdf);
};

describe("handoff sheets", () => {
  it("draws the board sheet in every setup", async () => {
    for (const s of PAYMENT_SETUPS) {
      setup = s;
      const pdf = await board({});
      expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
      save(`board-${s}.pdf`, pdf);
    }
    expect(headers["Content-Type"]).toBe("application/pdf");
  });

  it("draws the bookkeeper sheet for QuickBooks communities only", async () => {
    for (const s of PAYMENT_SETUPS) {
      setup = s;
      if (s.startsWith("quickbooks")) {
        const pdf = await book({});
        expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
        save(`bookkeeper-${s}.pdf`, pdf);
      } else {
        await expect(book({})).rejects.toMatchObject({ statusCode: 404 });
      }
    }
  });

  it("lets a bookkeeper have theirs but not the board's, and an owner neither", async () => {
    role = emptyRoleContext("o1");
    role.areas.bookkeeper.canWork = true;
    await expect(book({})).resolves.toBeTruthy();
    await expect(board({})).rejects.toMatchObject({ statusCode: 403 });
    role = emptyRoleContext("o1");
    await expect(book({})).rejects.toMatchObject({ statusCode: 403 });
    role.hats.board = true;
    await expect(board({})).resolves.toBeTruthy();
  });

  it("is off with the flag", async () => {
    delete process.env.PAYMENT_OPTIONS;
    await expect(board({})).rejects.toMatchObject({ statusCode: 503 });
    process.env.PAYMENT_OPTIONS = "1";
  });
});
