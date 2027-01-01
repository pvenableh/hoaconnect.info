/**
 * Once a community's finance is off, no money route answers: every route under
 * the money, expense and fund folders (and the Stripe saved-method one) asks
 * the module check. The check itself is tests/server/addons-check.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const API = resolve(process.cwd(), "core/server/api");
const files = (dir: string): string[] =>
  readdirSync(join(API, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(dir, f));

const ROUTES = [...files("org/money"), ...files("org/expenses"), ...files("org/funds"), "stripe/connect/setup-intent.post.ts"];

/** The opening routes' shared guards (core/server/utils/opening.ts): role, then the module. */
const OPENING_GUARDS = ["requireOpeningRead", "requireOpeningWrite"];
/** The approvals routes' guards (core/server/utils/money-approvals.ts): each kind under its own modules (4.4a). */
const APPROVAL_GUARDS = ["requireApprovalModule", "visibleApprovalKinds"];
/** The payout-account routes' guard (core/server/utils/payout-accounts.ts, 6.2a): role, then payments or funds. */
const PAYOUT_GUARDS = ["guardPayoutAccounts"];
/** The ways-to-pay routes' shared guards (docs/spec-payment-options.md §5): each asks the payments module itself. */
const WAYS_GUARDS = [["paymentContext", "payment-settings"], ["waysMember", "ways-to-pay"], ["requireLedgerFiles", "ledger-files"]] as const;
/** Finances and the month sheet (docs/spec-finance-dashboard.md §6.3): Expenses, or Financial reports where months are typed. */
const MONTH_GUARDS = [["requireFinancesModule", "finances-viewer"], ["readMonthContext", "month-totals"]] as const;
/** The handoff sheets' shared guard (docs/spec-guides.md §5): it asks the payments module itself. */
const HANDOFF_GUARDS = [["handoffContext", "handoff"]] as const;
/** Files on past payments (docs/spec-transaction-files.md): both read through `ownersRead`, which asks Finances' module check. */
const FILE_GUARDS = ["ownersPaymentFiles", "streamForOwners"];
const CHECKS = new RegExp(`(?:await|return|=>) (?:${FILE_GUARDS.join("|")})\\(|await (${[...MONTH_GUARDS.map(([name]) => name), "requireModule", "requireAnyModule", "receivablesViewer", ...OPENING_GUARDS, ...APPROVAL_GUARDS, ...PAYOUT_GUARDS, ...WAYS_GUARDS.map(([name]) => name), ...HANDOFF_GUARDS.map(([name]) => name)].join("|")})\\(`);

describe("money routes check the finance setting", () => {
  it.each(ROUTES)("%s", (file) => {
    expect(readFileSync(join(API, file), "utf8")).toMatch(CHECKS);
  });

  it.each([...MONTH_GUARDS, ...WAYS_GUARDS, ...HANDOFF_GUARDS])("%s asks the module check itself", (name, file) => {
    const source = readFileSync(resolve(process.cwd(), `core/server/utils/${file}.ts`), "utf8");
    const body = source.slice(source.indexOf(`export async function ${name}(`)).split("\n}\n")[0];
    expect(body).toMatch(/await requireModule\(/);
  });

  it.each([...FILE_GUARDS.map((name) => [name, "ownersRead"]), ["ownersRead", "requireFinancesModule"]])("%s asks %s", (name, guard) => {
    const source = readFileSync(resolve(process.cwd(), "core/server/utils/transaction-files.ts"), "utf8");
    const body = source.slice(source.indexOf(`async function ${name}(`)).split("\n}\n")[0];
    expect(body).toContain(`await ${guard}(`);
  });

  it.each(APPROVAL_GUARDS)("%s asks the module check itself", (name) => {
    const source = readFileSync(resolve(process.cwd(), "core/server/utils/money-approvals.ts"), "utf8");
    const body = source.slice(source.indexOf(`export async function ${name}(`)).split("\n}\n")[0];
    expect(body).toMatch(/await requireAnyModule\(/);
  });

  it.each(OPENING_GUARDS)("%s asks the module check itself", (name) => {
    const source = readFileSync(resolve(process.cwd(), "core/server/utils/opening.ts"), "utf8");
    const body = source.slice(source.indexOf(`export async function ${name}(`)).split("\n}\n")[0];
    expect(body).toMatch(/await requireAnyModule\(/);
  });

  it.each(PAYOUT_GUARDS)("%s asks the module check itself", (name) => {
    const source = readFileSync(resolve(process.cwd(), "core/server/utils/payout-accounts.ts"), "utf8");
    const body = source.slice(source.indexOf(`export async function ${name}(`)).split("\n}\n")[0];
    expect(body).toMatch(/await requireAnyModule\(/);
  });
});
