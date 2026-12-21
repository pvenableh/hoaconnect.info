/**
 * Where an offline payment is sent (docs/spec-payment-options.md §3.2). Pure.
 */
export interface PayToAccount {
  id: string;
  name?: string | null;
  bank_account?: string | null;
  is_default?: boolean | null;
  zelle_address?: string | null;
  zelle_name?: string | null;
  zelle_qr?: string | null;
  check_payee?: string | null;
  check_address?: string | null;
  check_dropbox?: string | null;
  bill_pay_reference?: string | null;
  memo?: string | null;
  status?: string | null;
}

export const isActivePayTo = (a: PayToAccount) => a.status !== "archived";

export function defaultPayTo(accounts: readonly PayToAccount[]): PayToAccount | null {
  return accounts.find((a) => isActivePayTo(a) && a.is_default) ?? null;
}

/** The fund's own account when active, else the default, else null. */
export function payToOfFund(fund: { pay_to?: unknown } | null | undefined, accounts: readonly PayToAccount[]): PayToAccount | null {
  const raw = fund?.pay_to;
  const id = raw && typeof raw === "object" ? String((raw as { id?: unknown }).id ?? "") : raw ? String(raw) : "";
  const own = id ? accounts.find((a) => a.id === id && isActivePayTo(a)) : null;
  return own ?? defaultPayTo(accounts);
}

export const DEFAULT_MEMO = "Unit {unit}";

/** "Unit 4B", "Unit 4A, 4B"; with no unit the token and the word before it go. */
export function memoFor(account: Pick<PayToAccount, "memo"> | null | undefined, unitNumbers: readonly string[]): string {
  const template = account?.memo?.trim() || DEFAULT_MEMO;
  const units = unitNumbers.map((u) => u.trim()).filter(Boolean);
  if (units.length) return template.replaceAll("{unit}", units.join(", "));
  return template.replace(/(\S+\s+)?\{unit\}/g, "").replace(/\s+/g, " ").trim();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** An email address, or a US phone stored `(305) 555-0142`; else null. */
export function cleanZelleAddress(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 120) return null;
  if (EMAIL.test(s)) return s;
  if (!/^\+?[\d\s().-]+$/.test(s)) return null;
  let d = s.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d)) return null;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** The details a member sends money by, in the words the ledger uses. */
export const SEND_FIELDS: ReadonlyArray<[keyof PayToAccount, string]> = [
  ["zelle_address", "Zelle address"],
  ["zelle_name", "Zelle name"],
  ["zelle_qr", "Zelle code"],
  ["check_payee", "check payee"],
  ["check_address", "check address"],
  ["check_dropbox", "drop box"],
  ["bill_pay_reference", "bill pay reference"],
  ["memo", "memo"],
];

export function detailsChanged(before: Partial<PayToAccount> | null | undefined, after: Partial<PayToAccount>): string[] {
  const v = (x: unknown) => (x == null ? "" : String(x).trim());
  return SEND_FIELDS.filter(([f]) => f in after && v(after[f]) !== v(before?.[f])).map(([, words]) => words);
}
