// POST /api/ai/ask, the asker's own balance (docs/spec-payments-owner.md §5A.5,
// §5A.7): answered from the payments reader, with no model call and no charge.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { todayDay } from "#core/server/utils/receivables";

const data = vi.hoisted(() => ({ current: null as any }));
const recorded = vi.hoisted(() => [] as any[]);
vi.mock("#core/server/utils/ai-activity", () => ({ recordAiActivity: async (_e: any, input: any) => void recorded.push(input) }));
vi.mock("#core/server/utils/my-account", () => ({
  readAccount: async () => data.current,
  balanceOfAccount: () => data.current.balance,
}));
// Guided search runs first since main's P7 (its own tests: ai-questions, search): nothing found here.
vi.mock("#core/server/utils/guided-search", async () => {
  const { searchViewerFrom } = await import("#core/shared/search/viewer");
  return {
    runGuidedSearch: async (_e: any, _orgId: string, userId: string, q: string) => ({
      q,
      viewer: searchViewerFrom({ userId, actors: ["member"] }),
      actors: ["member"],
      org: null,
      answers: [],
      passages: [],
      groups: [],
      extra: { org_name: [{ name: "Oak Court" }] },
    }),
  };
});
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/ai/ask.post")).default as (e: any) => Promise<any>;

const balance = { postedCents: 65000, onItsWayCents: 40300, unappliedCents: 4000, leftCents: 20700, creditAfterCents: 0, notYetDueCents: 0, notYetDueDay: null, accruedInterestCents: 0, everCharged: true, asOf: { source: "app", day: "2026-12-12" } };
let memberId: string | null;
let question: string;
const llm = vi.fn();
const wallet = vi.fn(async () => ({ balanceCredits: 0 }));
const charged = vi.fn();
let paymentsOn: boolean;

beforeEach(() => {
  memberId = "m-owen";
  question = "How much do I owe?";
  paymentsOn = true;
  data.current = { balance, isOwner: true, org: { testMode: true } };
  llm.mockClear();
  recorded.length = 0;
  wallet.mockClear();
  charged.mockClear();
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u" } }));
  vi.stubGlobal("readBody", async () => ({ question, slug: "oak" }));
  vi.stubGlobal("resolveOrgId", async () => "org-1");
  vi.stubGlobal("requireAiAccess", async () => {}); // the gate itself is ai-access-routes.test.ts
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: false }));
  vi.stubGlobal("checkMembership", async () => ({ isMember: true, memberId }));
  vi.stubGlobal("getBoardPosition", async () => null);
  vi.stubGlobal("getManagerGrants", async () => null);
  vi.stubGlobal("getTypedDirectus", () => ({ request: async () => [{ name: "Oak Court" }] }));
  vi.stubGlobal("requireFeature", async () => undefined);
  vi.stubGlobal("requireModule", async () => {
    if (!paymentsOn) throw Object.assign(new Error("off"), { statusCode: 404 });
  });
  vi.stubGlobal("todayDay", todayDay);
  vi.stubGlobal("getWalletSummary", wallet);
  vi.stubGlobal("setResponseStatus", () => undefined);
  vi.stubGlobal("getLlmProvider", llm);
  vi.stubGlobal("chargeForCompletion", charged);
});

describe("ask: the asker's own balance", () => {
  it("answers from the payments reader at zero credits, with no model call and no charge", async () => {
    const r = await handler({});
    expect(r.balance).toEqual(balance);
    expect(r.answer).toBe("You have $207.00 left to pay: $650.00 posted, $403.00 on its way, and $40.00 received but not yet applied. (test mode)");
    expect(r.citations).toEqual([{ kind: "account", label: "My account", href: "/oak/payments/account" }]);
    expect(r.credits).toBe(0);
    for (const fn of [llm, wallet, charged]) expect(fn).not.toHaveBeenCalled();
  });

  it("keeps the turn in the activity history, as an answer from the records", async () => {
    const r = await handler({});
    expect(recorded).toEqual([
      { orgId: "org-1", userId: "u", surface: "ask", question, answer: r.answer, citations: r.citations, route: "answer", why: "fact", model: expect.any(String) },
    ]);
  });

  // At zero credits, falling through shows as the insufficient-credits answer.
  it.each([
    ["a non-member", () => (memberId = null)],
    ["payments off", () => (paymentsOn = false)],
    ["a tenant never charged", () => (data.current = { balance: { ...balance, everCharged: false }, isOwner: false, org: { testMode: false } })],
    ["a question about the rules", () => (question = "What is the late fee?")],
  ])("%s falls through to the records", async (_name, set) => {
    set();
    expect(await handler({})).toEqual({ error: "insufficient_credits", balanceCredits: 0 });
  });
});
