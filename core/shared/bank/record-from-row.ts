/**
 * What a bank row says about the payment it is (docs/spec-payments-desk.md
 * §7.1): the method from the bank's wording and the check number when the name
 * carries one. Pure. The record sheet opens with these; a person may change
 * them.
 */
export interface RowWords {
  name?: string | null;
  merchant?: string | null;
}

const CHECK_WORDS = /\b(check|chk|deposit item)\b/i;
/** "CHECK 1042", "Chk #1042", "check no. 1042". A deposit count ("# 1") is not one. */
const CHECK_NUMBER = /\b(?:check|chk)\s*(?:#|no\.?|number)?\s*(\d{2,12})\b/i;

const ZELLE_WORDS = /\bzelle\b/i;

/** "Zelle payment from …" is Zelle (docs/spec-payment-options.md §6.4); a check's words are a check; else ACH. */
export function methodFromRow(row: RowWords): "check" | "ach" | "zelle" {
  const text = `${row.name ?? ""} ${row.merchant ?? ""}`;
  return ZELLE_WORDS.test(text) ? "zelle" : CHECK_WORDS.test(text) ? "check" : "ach";
}

export function checkNumberFromRow(row: RowWords): string {
  return CHECK_NUMBER.exec(row.name ?? "")?.[1] ?? CHECK_NUMBER.exec(row.merchant ?? "")?.[1] ?? "";
}
