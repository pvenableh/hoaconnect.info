/**
 * Checked, signed off, locked: the server half (docs/spec-month-close.md §3, §7, §8; package C.2), and the
 * writer's side of the lock (a checked month that takes an entry goes back to open; a closed year).
 * An in-memory Directus stands in; made-up ids only.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, row: any) => ({ op: "create", collection, row }),
  createItems: (collection: string, rows: any[]) => ({ op: "createMany", collection, rows }),
  updateItem: (collection: string, id: string, patch: any) => ({ op: "update", collection, id, patch }),
}));

import { postLedger } from "#core/server/utils/ledger-writer";
import { agreeReopen, askReopen, checkOrSignOffHolders, CloseRefusal, loadCloseContext, loadLocked, markChecked, signOff, typeBalance } from "#core/server/utils/month-close";
import type { MonthCheckView } from "#core/server/utils/month-check";
import { ACCOUNTING_WORDS } from "#core/shared/ledger/close/period";

type Db = Record<string, any[]>;
function directus(db: Db) {
  let n = 0;
  const ok = (row: any, filter: Record<string, any>): boolean =>
    Object.entries(filter).every(([k, v]) => {
      if (!v || typeof v !== "object") return true;
      const val = row[k] && typeof row[k] === "object" && "id" in row[k] ? row[k].id : row[k];
      if ("_eq" in v) return String(val) === String(v._eq);
      if ("_in" in v) return v._in.map(String).includes(String(val));
      if ("_null" in v) return v._null ? val == null : val != null;
      if ("_between" in v) return val >= v._between[0] && val <= v._between[1];
      return true;
    });
  return {
    request: async (op: any) => {
      const rows = (db[op.collection] ??= []);
      if (op.op === "read") {
        let out = rows.filter((r) => ok(r, op.query.filter ?? {}));
        if (op.query.sort) out = [...out].sort((a, b) => String(a[op.query.sort[0]]).localeCompare(String(b[op.query.sort[0]])));
        return op.query.limit > 0 ? out.slice(0, op.query.limit) : out;
      }
      if (op.op === "create") {
        const row = { id: `gen-${++n}`, ...op.row };
        rows.push(row);
        return row;
      }
      if (op.op === "update") {
        const row = rows.find((r) => r.id === op.id);
        Object.assign(row, op.patch);
        return row;
      }
      for (const r of op.rows) rows.push({ id: `gen-${++n}`, ...r });
      return [];
    },
  };
}

const ORG = "org-1";
const term = (title: string) => ({ title, status: "published", term_start: "2026-01-01", term_end: null });
const member = (id: string, titles: string[] = [], extra: Record<string, unknown> = {}) => ({ id, organization: ORG, user: `u-${id}`, status: "active", role: "r-owner", manager_permissions: null, board_member_terms: titles.map(term), ...extra });
const seed = (over: Partial<Db> = {}, org: Record<string, any> = {}): Db => ({
  hoa_organizations: [{ id: ORG, slug: "test-condo", modules: { finance_level: "track" }, payment_setup: "hoa_connect", timezone: "America/New_York", books_start_date: "2026-06-01", ...org }],
  hoa_members: [member("tre", ["treasurer"]), member("pres", ["president"]), member("dir", ["director"]), member("own"), member("mgr", [], { role: "r-pm", manager_permissions: { billing: true } })],
  ledger_periods: [],
  ledger_years: [],
  ledger_bank_checks: [],
  bank_accounts: [{ id: "OPB", organization: ORG, fund: "OP" }],
  payment_expenses: [],
  oversight_grants: [],
  ...over,
});
const NOW = new Date("2026-12-10T16:00:00Z");
const ctxFor = (db: Db, user: string) => loadCloseContext(directus(db), ORG, `u-${user}`, { flag: "1", now: NOW, pmRoleId: "r-pm" });
const view = (over: Partial<MonthCheckView> = {}): MonthCheckView => ({
  period: "2026-11",
  state: "open",
  checkedBy: null,
  signedBy: null,
  accounts: [
    { account: "OPB", name: "Operating", ledgerCents: 150000, bankCents: 145000, bankSource: "typed", needsBalance: false, onTheWay: { count: 1, cents: 5000 }, toLookAt: [], noted: [], agrees: true },
  ],
  toLookAtCount: 0,
  agrees: true,
  ...over,
});
const passing = ["R-L1", "R-L2", "R-L3", "R-L4", "R-L5", "R-L6", "R-L7", "R-L8", "R-L9"].map((rule) => ({ rule, ok: true }));
const octSigned = { id: "p10", organization: ORG, period: "2026-10", scope_key: `${ORG}:2026-10`, state: "signed_off", checked_by: "u-tre", signed_by: "u-pres", reopened: [] };
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(CloseRefusal);
  expect(e.message).not.toMatch(ACCOUNTING_WORDS);
  return e as CloseRefusal;
};

describe("loadCloseContext", () => {
  it("is null when the community keeps no ledger, and for 605 Lincoln", async () => {
    expect(await loadCloseContext(directus(seed()), ORG, "u-tre", { flag: undefined })).toBeNull();
    expect(await loadCloseContext(directus(seed({}, { slug: "605-lincoln" })), ORG, "u-tre", { flag: "1" })).toBeNull();
    expect(await loadLocked(directus(seed({}, { payment_setup: "other_system" })), ORG, { flag: "1" })).toBeNull();
  });
  it("gives the §7.3 defaults from board seats and the manager's billing grant", async () => {
    const db = seed();
    expect([...(await ctxFor(db, "tre"))!.actor!.grants].sort()).toEqual(["adjust_approve", "books_view", "month_check", "month_signoff"]);
    expect([...(await ctxFor(db, "pres"))!.actor!.grants].sort()).toEqual(["books_view", "month_signoff"]);
    expect([...(await ctxFor(db, "mgr"))!.actor!.grants].sort()).toEqual(["books_view", "month_check"]);
    expect((await ctxFor(db, "own"))!.actor!.grants.size).toBe(0);
    expect((await ctxFor(db, "nobody"))!.actor).toBeNull();
  });
});

describe("open → checked → signed off", () => {
  it("the checker types the balance and notes an item; marks checked; a second person signs off and freezes the checks", async () => {
    const db = seed({ ledger_periods: [octSigned] });
    const c = directus(db);
    await typeBalance(c, (await ctxFor(db, "tre"))!, { period: "2026-11", bankAccount: "OPB", balanceCents: 145000, noteRef: "payment_deposits:d9", noteText: "Deposited Nov 30" });
    expect(db.ledger_bank_checks![0]).toMatchObject({ scope_key: "OPB:2026-11", bank_balance_cents: 145000, bank_balance_source: "typed", typed_by: "u-tre", items: { noted: ["payment_deposits:d9"] } });

    await markChecked(c, (await ctxFor(db, "tre"))!, "2026-11", view(), passing);
    expect(db.ledger_periods!.find((p) => p.period === "2026-11")).toMatchObject({ scope_key: `${ORG}:2026-11`, state: "checked", checked_by: "u-tre" });

    expect(await signOff(c, (await ctxFor(db, "pres"))!, "2026-11", view())).toEqual({});
    expect(db.ledger_periods!.find((p) => p.period === "2026-11")).toMatchObject({ state: "signed_off", signed_by: "u-pres" });
    expect(db.ledger_bank_checks).toHaveLength(1);
    expect(db.ledger_bank_checks![0]).toMatchObject({ ledger_balance_cents: 150000, bank_balance_cents: 145000, on_the_way_cents: 5000, agrees: true, bank_balance_source: "typed" });
    expect(await loadLocked(c, ORG, { flag: "1" })).toEqual(["2026-10", "2026-11"]);
  });

  it("the checker can never sign off, even holding both grants", async () => {
    const db = seed({ ledger_periods: [octSigned, { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre", reopened: [] }] });
    const e = await refusal(signOff(directus(db), (await ctxFor(db, "tre"))!, "2026-11", view()));
    expect(e.message).toBe("You checked November, so a second person has to sign it off.");
  });

  it("months close in order, and a board member without the check grant cannot check", async () => {
    const db = seed();
    expect((await refusal(markChecked(directus(db), (await ctxFor(db, "tre"))!, "2026-11", view(), passing))).message).toMatch(/October has to be signed off first/);
    expect((await refusal(markChecked(directus(db), (await ctxFor(db, "pres"))!, "2026-06", view(), passing))).statusCode).toBe(403);
  });

  it("when only two people hold the grants (an accountant and an adviser), an adviser off the board cannot sign", async () => {
    const db = seed({
      hoa_members: [member("acct"), member("adv"), member("pres", ["president"])],
      oversight_grants: [
        { organization: ORG, holder_member: "acct", grant: "month_check" },
        { organization: ORG, holder_member: "adv", grant: "month_signoff" },
        { organization: ORG, holder_member: "pres", grant: "books_view" },
      ],
      ledger_periods: [octSigned, { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-acct", reopened: [] }],
    });
    const ctx = (await ctxFor(db, "adv"))!;
    expect(checkOrSignOffHolders(ctx)).toBe(2);
    expect((await refusal(signOff(directus(db), ctx, "2026-11", view()))).message).toMatch(/must be signed off by a board member/);
  });

  it("a signer who paid an expense that month is warned first, and signs when they confirm", async () => {
    const db = seed({
      ledger_periods: [octSigned, { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre", reopened: [] }],
      payment_expenses: [{ id: "e1", organization: ORG, status: "paid", paid_date: "2026-11-14", entered_by: "u-tre", paid_by: "u-pres" }],
    });
    const ctx = (await ctxFor(db, "pres"))!;
    const e = await refusal(signOff(directus(db), ctx, "2026-11", view()));
    expect((e as unknown as { warning: boolean }).warning).toBe(true);
    expect((await signOff(directus(db), ctx, "2026-11", view(), { confirmed: true })).warning).toMatch(/paid an expense in November/);
  });

  it("refuses to sign off a month that no longer agrees with the bank", async () => {
    const db = seed({ ledger_periods: [octSigned, { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre", reopened: [] }] });
    expect((await refusal(signOff(directus(db), (await ctxFor(db, "pres"))!, "2026-11", view({ agrees: false })))).message).toMatch(/no longer agrees/);
  });

  it("tells someone without the right so, even when the month no longer agrees (walk S13)", async () => {
    const db = seed({ ledger_periods: [octSigned, { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre", reopened: [] }] });
    const ctx = (await ctxFor(db, "mgr"))!;
    expect((await refusal(signOff(directus(db), ctx, "2026-11", view({ agrees: false })))).message).toMatch(/can't sign off a month/);
  });
});

describe("reopening (§3.3)", () => {
  const months = () => [
    { ...octSigned, id: "p09", period: "2026-09", scope_key: `${ORG}:2026-09` },
    octSigned,
    { id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre", reopened: [] },
  ];

  it("one asks with a reason, a different one agrees; that month and every later closed month reopen, logged on the row", async () => {
    const db = seed({ ledger_periods: months() });
    await askReopen(directus(db), (await ctxFor(db, "pres"))!, "2026-09", "A check was recorded twice");
    expect((await refusal(agreeReopen(directus(db), (await ctxFor(db, "pres"))!, "2026-09"))).message).toMatch(/second person/);
    expect(await agreeReopen(directus(db), (await ctxFor(db, "dir"))!, "2026-09")).toEqual(["2026-09", "2026-10", "2026-11"]);
    const sep = db.ledger_periods!.find((p) => p.period === "2026-09")!;
    expect(sep).toMatchObject({ state: "open", signed_by: null, checked_by: null });
    expect(sep.reopened).toEqual([expect.objectContaining({ asked_by: "u-pres", reason: "A check was recorded twice", agreed_by: "u-dir", periods: ["2026-09", "2026-10", "2026-11"] })]);
    expect(db.ledger_periods!.every((p) => p.state === "open")).toBe(true);
  });

  it("never after the fiscal year closes", async () => {
    const db = seed({ ledger_periods: months(), ledger_years: [{ organization: ORG, fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31", state: "closed" }] });
    expect((await refusal(askReopen(directus(db), (await ctxFor(db, "pres"))!, "2026-09", "x"))).message).toMatch(/year is closed/);
  });
});

describe("the writer and the month's state", () => {
  const ledgerSeed = (over: Partial<Db> = {}) =>
    seed({
      finance_funds: [{ id: "OP", organization: ORG, kind: "operating" }],
      bank_accounts: [{ id: "OPB", organization: ORG, fund: "OP", receives_payments: true }],
      payment_requests: [], payment_transactions: [], payment_allocations: [], fund_transfers: [], payment_deposits: [], ledger_entries: [], ledger_lines: [],
      ...over,
    });
  const expense = (date: string) => ({ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: date });

  it("a checked month that takes a new entry goes back to open, and says why", async () => {
    const db = ledgerSeed({ ledger_periods: [{ id: "p11", organization: ORG, period: "2026-11", state: "checked", checked_by: "u-tre" }], payment_expenses: [expense("2026-11-20")] });
    const res = await postLedger(directus(db), ORG, { now: NOW, flag: "1" });
    expect(res.backToOpen).toEqual(["2026-11"]);
    expect(db.ledger_periods![0]).toMatchObject({ state: "open", note: "Something new was recorded in November after it was checked, so it needs checking again." });
  });

  it("an entry whose month is signed off is booked in the earliest open month, and the checked month after it goes back to open", async () => {
    const db = ledgerSeed({
      ledger_periods: [{ id: "p10", organization: ORG, period: "2026-10", state: "signed_off" }, { id: "p11", organization: ORG, period: "2026-11", state: "checked" }],
      payment_expenses: [expense("2026-10-20")],
    });
    await postLedger(directus(db), ORG, { now: NOW, flag: "1" });
    expect(db.ledger_entries![0]).toMatchObject({ entry_date: "2026-11-01", period: "2026-11", corrects_period: "2026-10" });
    expect(db.ledger_periods!.find((p) => p.period === "2026-11")!.state).toBe("open");
    expect(db.ledger_periods!.find((p) => p.period === "2026-10")!.state).toBe("signed_off");
  });

  it("a month of a closed fiscal year takes nothing: the entry names it and lands after the year", async () => {
    const db = ledgerSeed({
      ledger_years: [{ organization: ORG, fiscal_year: 2025, starts_on: "2025-01-01", ends_on: "2025-12-31", state: "closed" }],
      payment_expenses: [expense("2025-12-20")],
    });
    await postLedger(directus(db), ORG, { now: NOW, flag: "1" });
    expect(db.ledger_entries![0]).toMatchObject({ entry_date: "2026-01-01", corrects_period: "2025-12" });
  });
});
