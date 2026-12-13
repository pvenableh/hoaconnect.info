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

export function methodFromRow(row: RowWords): "check" | "ach" {
  return CHECK_WORDS.test(`${row.name ?? ""} ${row.merchant ?? ""}`) ? "check" : "ach";
}

export function checkNumberFromRow(row: RowWords): string {
  return CHECK_NUMBER.exec(row.name ?? "")?.[1] ?? CHECK_NUMBER.exec(row.merchant ?? "")?.[1] ?? "";
}
