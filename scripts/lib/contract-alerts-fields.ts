/**
 * The fields for contract alerts (docs/spec-contract-alerts.md), on
 * `vendor_records`. The command is scripts/add-contract-alerts.ts; the run is
 * the one transaction files used: reads first, skips what exists, stops on a
 * conflict. It creates no collection and changes no row, rule or existing field.
 */
import { m2o, runTransactionFilesFields, type FieldSpec, type TransactionFilesOptions } from "./transaction-files-fields";
import { HANDLED_AS, RENEWALS, RENEWAL_LABELS } from "../../core/shared/vendors/contract-alerts";

const count = (field: string, note: string): FieldSpec => ({ field, type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", note } });
const HANDLED_LABELS: Record<(typeof HANDLED_AS)[number], string> = { kept: "Keep it", notice: "Notice given", done: "Handled" };

export const CONTRACT_ALERT_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "vendor_records",
    fields: () => [
      {
        field: "renewal", type: "string", schema: { is_nullable: false, default_value: "unknown" },
        meta: { interface: "select-dropdown", display: "labels", width: "half", note: "What happens when a contract ends.", options: { choices: RENEWALS.map((value) => ({ value, text: RENEWAL_LABELS[value] })) } },
      },
      count("renews_months", "How many months each renewal lasts."),
      count("notice_by_days", "The last day to give notice, in days before the end."),
      count("notice_from_days", "The first day to give notice, in days before the end."),
      m2o("also_tell", "directus_users", "Someone else to tell about it."),
      { field: "handled_term", type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "The last day of the term that was decided." } },
      {
        field: "handled_as", type: "string", schema: { is_nullable: true },
        meta: { interface: "select-dropdown", display: "labels", width: "half", note: "What was decided for that term.", options: { choices: HANDLED_AS.map((value) => ({ value, text: HANDLED_LABELS[value] })) } },
      },
      m2o("handled_by", "directus_users", "Who said so."),
      { field: "handled_at", type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "When." } },
    ],
  },
];

export const runContractAlertFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: [], extraFields: CONTRACT_ALERT_FIELDS });
