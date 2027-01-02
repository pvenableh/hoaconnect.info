/**
 * The fields for a contract or proposal becoming a project
 * (docs/plan-contract-to-project.md §6.1). The command is
 * scripts/add-contract-to-project.ts; the run is the one transaction files
 * used: reads first, skips what exists, stops on a conflict. It creates no
 * collection and changes no row, rule or existing field.
 */
import { m2o, runTransactionFilesFields, type FieldSpec, type TransactionFilesOptions } from "./transaction-files-fields";

/** What a dated step is, so a reminder can say the right sentence. `type` has no start, finish, warranty or notice. */
export const STEP_KINDS = [
  ["start", "Work starts"],
  ["payment", "Payment"],
  ["milestone", "Milestone"],
  ["finish", "Work ends"],
  ["warranty", "Warranty ends"],
  ["notice", "Last day to give notice"],
] as const;

export const CONTRACT_TO_PROJECT_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "hoa_project_events",
    fields: () => [
      m2o("record", "vendor_records", "The paper this step came from."),
      { field: "remind", type: "boolean", schema: { is_nullable: true, default_value: false }, meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note: "Send reminders about this date." } },
      m2o("remind_to", "directus_users", "Who to remind. Empty: whoever the step is assigned to, else the project's people."),
      {
        field: "kind_hint", type: "string", schema: { is_nullable: true },
        meta: { interface: "select-dropdown", display: "labels", width: "half", note: "What this date is.", options: { choices: STEP_KINDS.map(([value, text]) => ({ value, text })) } },
      },
    ],
  },
  {
    collection: "hoa_projects",
    fields: () => [
      { field: "update_asked", type: "json", schema: { is_nullable: true }, meta: { interface: "input-code", special: ["cast-json"], width: "full", options: { language: "json" }, note: "Moments already offered or dismissed for telling residents." } },
    ],
  },
];

export const runContractToProjectFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: [], extraFields: CONTRACT_TO_PROJECT_FIELDS });
