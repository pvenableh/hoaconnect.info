/**
 * What an adopted budget said before each change (docs/spec-finance-dashboard.md
 * §10). One empty list on `budgets`; no row is written and no permission is made.
 */
import { runTransactionFilesFields, type FieldSpec, type TransactionFilesOptions } from "./transaction-files-fields";

export const BUDGET_VERSIONS_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "budgets",
    fields: () => [
      { field: "earlier_versions", type: "json", schema: { is_nullable: true }, meta: { interface: "input-code", special: ["cast-json"], readonly: true, width: "full", note: "For each change after it was adopted, oldest first: the day, the reason and the figures before it." } },
    ],
  },
];

export const runBudgetVersionsFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: [], extraFields: BUDGET_VERSIONS_FIELDS });
