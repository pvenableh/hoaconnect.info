/**
 * States that ban a fee on how an owner pays (docs/spec-payments-exact.md
 * §1.1 rule 5; research in docs/plan-payments-easy.md §12 R1, from the NCSL
 * compilation). The state is the community's (`hoa_organizations.state`, D-G).
 *
 * `card` says which cards a surcharge is banned on:
 * - `credit`: credit (and charge) cards;
 * - `credit_debit`: any card;
 * - `debit_only`: debit and prepaid only (already never surcharged, by card rules).
 * `bank: true` bans a fee on a bank (ACH) payment too.
 *
 * Every entry is `confirmed: false` until its statute is read; unconfirmed
 * entries still apply (conservative). Minnesota is a 5% limit, not a ban: at
 * 3% it needs no entry. Whether HOA dues are a "sale" under these statutes is
 * not settled either; the list errs towards no fee.
 */
import type { CardFunding, PayMethod } from "./quote";

export interface SurchargeRule {
  card: "credit" | "credit_debit" | "debit_only";
  bank: boolean;
  cite: string;
  confirmed: boolean;
}

export const SURCHARGE_RULES: Readonly<Record<string, SurchargeRule>> = {
  CA: { card: "credit", bank: false, cite: "Cal. Civ. Code §1748.1", confirmed: false },
  CO: { card: "credit", bank: false, cite: "Colo. Rev. Stat. §5-2-212", confirmed: false },
  CT: { card: "credit_debit", bank: true, cite: "Conn. Gen. Stat. §42-133ff (any method of payment)", confirmed: false },
  FL: { card: "credit", bank: false, cite: "Fla. Stat. §501.0117", confirmed: false },
  KS: { card: "credit_debit", bank: false, cite: "Kan. Stat. Ann. §16a-2-403", confirmed: false },
  MA: { card: "credit", bank: false, cite: "Mass. Gen. Laws ch. 140D §28A", confirmed: false },
  ME: { card: "credit_debit", bank: false, cite: "9-A M.R.S. §8-509", confirmed: false },
  NY: { card: "credit_debit", bank: false, cite: "N.Y. Gen. Bus. Law §518", confirmed: false },
  OK: { card: "credit_debit", bank: false, cite: "Okla. Stat. tit. 14A §2-211", confirmed: false },
  PR: { card: "credit", bank: false, cite: "P.R. Laws Ann. tit. 10 §11", confirmed: false },
  TX: { card: "debit_only", bank: false, cite: "Tex. Bus. & Com. Code §604A.001 et seq.", confirmed: false },
};

const NAMES: Readonly<Record<string, string>> = {
  CALIFORNIA: "CA",
  COLORADO: "CO",
  CONNECTICUT: "CT",
  FLORIDA: "FL",
  KANSAS: "KS",
  MASSACHUSETTS: "MA",
  MAINE: "ME",
  "NEW YORK": "NY",
  OKLAHOMA: "OK",
  "PUERTO RICO": "PR",
  TEXAS: "TX",
};

/** The two-letter code for a state as communities type it ("ct", "Connecticut", " CT "); null when blank. */
export function stateCode(state: string | null | undefined): string | null {
  const s = String(state ?? "").trim().toUpperCase().replace(/\s+/g, " ").replace(/\.$/, "");
  if (!s) return null;
  return NAMES[s] ?? s;
}

/** The rule for a community's state, if it has one. */
export function surchargeRuleFor(state: string | null | undefined): SurchargeRule | null {
  const code = stateCode(state);
  return code ? (SURCHARGE_RULES[code] ?? null) : null;
}

/**
 * Does the community's state ban a fee on this payment? `cardFunding`
 * "unknown" reads as credit (priced as credit, re-priced at confirm, D-A).
 */
export function stateDisallowsFee(state: string | null | undefined, method: PayMethod, cardFunding: CardFunding = "unknown"): boolean {
  const rule = surchargeRuleFor(state);
  if (!rule) return false;
  if (method === "us_bank_account") return rule.bank;
  const debitLike = cardFunding === "debit" || cardFunding === "prepaid";
  if (rule.card === "credit_debit") return true;
  if (rule.card === "credit") return !debitLike;
  return debitLike;
}
