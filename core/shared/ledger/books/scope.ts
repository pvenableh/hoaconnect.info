/**
 * Does a community keep a fund ledger? (docs/spec-fund-ledger.md §1 rule 1.)
 * Pure: the env flag is passed in.
 */
import { financeLevelOf } from "../../finance/levels";

/** Communities the ledger never touches, by slug (plan §2: 605 Lincoln is live with finance off). */
export const LEDGER_NEVER = ["605-lincoln"];

export interface LedgerScopeOrg {
  slug?: string | null;
  modules?: unknown;
  payment_setup?: string | null;
}

export function ledgerScope(org: LedgerScopeOrg | null | undefined, flag: string | undefined): { on: boolean; why?: string } {
  if (flag !== "1") return { on: false, why: "FUND_LEDGER is not 1" };
  if (!org) return { on: false, why: "no community" };
  if (org.slug && LEDGER_NEVER.includes(org.slug)) return { on: false, why: "never touched" };
  if (financeLevelOf(org.modules) === "records") return { on: false, why: "finance level is Records" };
  if (org.payment_setup && org.payment_setup !== "hoa_connect") return { on: false, why: "another system keeps the books" };
  return { on: true };
}
