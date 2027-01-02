/**
 * The schema for what each home still owes on a project
 * (docs/plan-nested-projects.md §4.6). The command is scripts/add-project-home-owed.ts.
 *
 *   project_home_owed (new)   One home on one project: what it owes, and the
 *                             day that was true.
 */
import { authorFields, m2o, organization, runTransactionFilesFields, type NewCollection, type TransactionFilesOptions } from "./transaction-files-fields";

export const PROJECT_HOME_OWED: readonly NewCollection[] = [
  {
    collection: "project_home_owed",
    icon: "home",
    note: "What a home still owes on a project (docs/plan-nested-projects.md). Changes no balance. Server token only.",
    fields: () => [
      organization(),
      m2o("project", "hoa_projects", "The project.", "CASCADE", true),
      m2o("unit", "hoa_units", "The home.", "CASCADE", true),
      { field: "owed", type: "decimal", schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 }, meta: { interface: "input", width: "half", note: "What it still owed on that day, in dollars." } },
      { field: "owed_on", type: "date", schema: { is_nullable: false }, meta: { interface: "datetime", width: "half", note: "The day that was true." } },
      ...authorFields(),
    ],
  },
];

export const runProjectHomeOwedFields = (opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) =>
  runTransactionFilesFields({ ...opts, collections: PROJECT_HOME_OWED, extraFields: [] });
