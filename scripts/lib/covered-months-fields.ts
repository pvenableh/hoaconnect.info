/**
 * Two optional dates on an expense: the first and last day it covers
 * (docs/spec-finance-dashboard.md §9). No row is written and no permission is
 * made. The run is the one transaction files used: reads first, skips what
 * exists, stops on a conflict.
 */
import { runTransactionFilesFields, type FieldSpec, type TransactionFilesOptions } from "./transaction-files-fields";

const date = (field: string, note: string): FieldSpec => ({ field, type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });

export const COVERED_MONTHS_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "payment_expenses", fields: () => [date("covers_from", "The first day it covers, when it covers more than a month."), date("covers_to", "The last day it covers. Changes no total.")] },
];

export const runCoveredMonthsFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: [], extraFields: COVERED_MONTHS_FIELDS });
