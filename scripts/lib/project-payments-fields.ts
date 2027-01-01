/**
 * The schema for a project's past payments and meetings (docs/spec-project-story.md
 * §3). The command is scripts/add-project-payments.ts; the run itself is the one
 * transaction files used: reads first, skips what exists, stops on a conflict.
 *
 *   project_payments (new)         A past bank row, or part of one, spent on a
 *                                  project. Changes no figure in Past Years.
 *                                  `row` is emptied when its statement is
 *                                  removed; the date and amount stay.
 *   hoa_project_events.meeting     The meeting a step was decided at.
 */
import {
  authorFields, m2o, organization, runTransactionFilesFields,
  type FieldSpec, type NewCollection, type TransactionFilesOptions,
} from "./transaction-files-fields";

export const PROJECT_PAYMENT_COLLECTIONS: readonly NewCollection[] = [
  {
    collection: "project_payments",
    icon: "payments",
    note: "A past bank payment, or part of one, for a project (docs/spec-project-story.md). Server token only.",
    fields: () => [
      organization(),
      m2o("project", "hoa_projects", "The project it paid for.", "CASCADE", true),
      m2o("row", "bank_transactions", "The past bank row; empty once its statement is removed."),
      m2o("step", "hoa_project_events", "The step it belongs to."),
      { field: "paid_on", type: "date", schema: { is_nullable: false }, meta: { interface: "datetime", width: "half", note: "The bank's date." } },
      { field: "amount", type: "decimal", schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 }, meta: { interface: "input", width: "half", note: "What of the row was for this project, in dollars, above zero." } },
      { field: "label", type: "string", schema: { is_nullable: false, max_length: 120 }, meta: { interface: "input", width: "full", note: "What it was for: Roof contract, Permits." } },
      ...authorFields(),
    ],
  },
];

export const PROJECT_PAYMENT_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "hoa_project_events", fields: () => [m2o("meeting", "hoa_meetings", "The meeting this step was decided at.")] },
];

export const runProjectPaymentsFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: PROJECT_PAYMENT_COLLECTIONS, extraFields: PROJECT_PAYMENT_FIELDS });
