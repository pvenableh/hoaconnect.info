/**
 * The schema for a vendor's people, papers and payments (docs/spec-vendor-history.md).
 * The command is scripts/add-vendor-history.ts; the run itself is the one
 * transaction files used: reads first, skips what exists, stops on a conflict.
 *
 *   vendor_contacts (new)          A person at a vendor.
 *   vendor_records (new)           A proposal, contract, invoice or licence, with its file.
 *   vendor_record_payments (new)   A payment made under one of those. Changes no figure.
 *   hoa_vendors.services           What they do, in the board's words.
 *   hoa_vendors.referred_by        Who suggested them.
 *   hoa_vendors.status             One more choice: `reference`, on file and never hired.
 */
import {
  authorFields, m2o, organization, runTransactionFilesFields,
  type FieldSpec, type NewCollection, type TransactionFilesOptions,
} from "./transaction-files-fields";
import { AMOUNT_PER, AMOUNT_PER_LABELS, RECORD_KINDS, RECORD_KIND_LABELS, RECORD_OUTCOMES, RECORD_OUTCOME_LABELS } from "../../core/shared/vendors/history";

const text = (field: string, max: number, note: string, required = false): FieldSpec => ({
  field, type: "string", schema: { is_nullable: !required, max_length: max }, meta: { interface: "input", width: "half", note },
});
const long = (field: string, note: string): FieldSpec => ({ field, type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note } });
const date = (field: string, note: string): FieldSpec => ({ field, type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const choice = (field: string, keys: readonly string[], labels: Record<string, string>, fallback: string, note: string): FieldSpec => ({
  field, type: "string", schema: { is_nullable: false, default_value: fallback },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: keys.map((value) => ({ value, text: labels[value] })) } },
});
const vendor = () => m2o("vendor", "hoa_vendors", "The vendor.", "CASCADE", true);

export const VENDOR_HISTORY_COLLECTIONS: readonly NewCollection[] = [
  {
    collection: "vendor_contacts",
    icon: "contacts",
    note: "A person at a vendor (docs/spec-vendor-history.md). Server token only.",
    fields: () => [organization(), vendor(), text("name", 120, "Their name.", true), text("role", 120, "What they do there."), text("email", 200, "Email."), text("phone", 60, "Phone."), text("note", 300, "Anything to remember."), ...authorFields()],
  },
  {
    collection: "vendor_records",
    icon: "description",
    note: "A proposal, contract, invoice or licence from a vendor (docs/spec-vendor-history.md). Server token only.",
    fields: () => [
      organization(),
      vendor(),
      choice("kind", RECORD_KINDS, RECORD_KIND_LABELS, "other", "What it is."),
      text("title", 160, "What it is for.", true),
      choice("outcome", RECORD_OUTCOMES, RECORD_OUTCOME_LABELS, "unknown", "What the board decided."),
      { field: "amount", type: "decimal", schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 2 }, meta: { interface: "input", width: "half", note: "The price, in dollars." } },
      choice("amount_per", AMOUNT_PER, AMOUNT_PER_LABELS, "once", "How often that price is paid."),
      date("dated_on", "The date on it."),
      date("starts_on", "When it starts."),
      date("ends_on", "When it ends."),
      long("summary", "The terms worth remembering."),
      m2o("file", "directus_files", "The document."),
      m2o("project", "hoa_projects", "The project it was for."),
      text("import_key", 160, "Set by an import, so running it again adds nothing twice."),
      ...authorFields(),
    ],
  },
  {
    collection: "vendor_record_payments",
    icon: "link",
    note: "A payment made under a vendor's contract or proposal (docs/spec-vendor-history.md). Changes no figure. Server token only.",
    fields: () => [
      organization(),
      m2o("record", "vendor_records", "The contract, proposal or invoice.", "CASCADE", true),
      m2o("row", "bank_transactions", "The past bank row; empty once its statement is removed."),
      m2o("expense", "payment_expenses", "The expense."),
      text("row_text", 300, "The payment's date, name and amount when connected."),
      ...authorFields(),
    ],
  },
];

export const VENDOR_HISTORY_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "hoa_vendors", fields: () => [text("services", 255, "What they do, in the board's words: Cameras, Gates."), text("referred_by", 160, "Who suggested them.")] },
];

export async function runVendorHistoryFields(opts: Pick<TransactionFilesOptions, "api" | "apply" | "log">) {
  const log = opts.log ?? console.log;
  const { changes } = await runTransactionFilesFields({ ...opts, collections: VENDOR_HISTORY_COLLECTIONS, extraFields: VENDOR_HISTORY_FIELDS });
  // Directus offers only the choices listed, and the type generator reads them.
  const status = await opts.api("/fields/hoa_vendors/status");
  const choices = (status?.meta?.options?.choices ?? []) as Array<{ value: string; text: string }>;
  log("\n📁 hoa_vendors.status");
  if (choices.some((c) => c.value === "reference")) log("   ⏭️  the choice reference exists");
  else {
    const what = "add the choice reference to hoa_vendors.status";
    changes.push(what);
    if (!opts.apply) log(`   🔎 would ${what}`);
    else {
      await opts.api("/fields/hoa_vendors/status", {
        method: "PATCH",
        body: { meta: { options: { ...(status?.meta?.options ?? {}), choices: [...choices, { text: "Never hired (reference)", value: "reference" }] } } },
      });
      log(`   ✅ ${what}`);
    }
  }
  return { changes };
}
