/**
 * Names on payments (docs/spec-bank-accounts.md §12): the names a unit or a
 * vendor goes by at the bank, and whose payment a bank row is.
 *
 *   payment_names            new collection: one row per name, ended and never deleted
 *   bank_transactions.unit       M2O hoa_units: the unit a person confirmed
 *   bank_transactions.vendor     M2O hoa_vendors: the vendor a person confirmed
 *   bank_transactions.party_by   M2O directus_users: who confirmed it
 *   bank_transactions.party_at   timestamp: when
 *
 * Additive: no row, rule or existing field changes. No permissions: no Directus
 * policy reads or writes `payment_names`; every read and write is a route under
 * /api/org with the app's token.
 *
 *   pnpm add:payment-names             the dry run, and the default
 *   pnpm add:payment-names --apply --backup <new file.json>
 *       saves bank_transactions' fields and relations as they are, then writes
 *
 * Idempotent. Then: pnpm generate:types. To undo: delete the collection and the
 * four fields it added.
 */
import { writeFileSync } from "node:fs";

const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
const at = process.argv.indexOf("--backup");
const BACKUP = at === -1 ? undefined : process.argv[at + 1];
const NAMES = "payment_names";
const BANK = "bank_transactions";

if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
if (APPLY && (!BACKUP || BACKUP.startsWith("--"))) {
  console.error("❌ --apply needs --backup <new file.json>");
  process.exit(1);
}

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${URL_}${path}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as { data?: any }).data : null;
}
const post = (path: string, body: unknown) => call(path, { method: "POST", body: JSON.stringify(body) });

type Field = { field: string; type: string; schema: Record<string, unknown>; meta: Record<string, unknown>; to?: string; onDelete?: string };
const ref = (field: string, to: string, onDelete: string, note?: string, required = false): Field => ({
  field, to, onDelete, type: "uuid",
  schema: { is_nullable: !required },
  meta: { interface: "select-dropdown-m2o", width: "half", ...(required ? { required: true } : {}), ...(note ? { note } : {}) },
});
const when = (field: string, type: "date" | "timestamp", note?: string, special?: string[]): Field => ({
  field, type,
  schema: { is_nullable: true },
  meta: { interface: "datetime", width: "half", ...(special ? { special, readonly: true, hidden: true } : {}), ...(note ? { note } : {}) },
});
const text = (field: string, note: string): Field => ({ field, type: "string", schema: { is_nullable: false, max_length: 200 }, meta: { interface: "input", width: "half", required: true, note } });

const NAME_FIELDS: Field[] = [
  ref("organization", "hoa_organizations", "CASCADE", undefined, true),
  ref("unit", "hoa_units", "CASCADE", "The unit that goes by this name. A name has a unit or a vendor, not both."),
  ref("vendor", "hoa_vendors", "CASCADE", "The vendor that goes by this name."),
  text("name", "As it appears at the bank."),
  text("key", "The comparable form the app matches on. Set by the app."),
  { field: "holds_title", type: "boolean", schema: { is_nullable: false, default_value: false }, meta: { interface: "boolean", width: "half", note: "Units only: this name holds title to the unit. A record; it grants nothing." } },
  when("start_date", "date", "First day in use. Blank: not known."),
  when("end_date", "date", "Last day in use. Blank: still used. Names are ended, never deleted."),
  ref("added_by", "directus_users", "SET NULL"),
  ref("ended_by", "directus_users", "SET NULL"),
  when("ended_at", "timestamp", "When it was marked ended."),
  when("date_created", "timestamp", undefined, ["date-created"]),
  when("date_updated", "timestamp", undefined, ["date-updated"]),
];
const BANK_FIELDS: Field[] = [
  ref("unit", "hoa_units", "SET NULL", "The unit this payment is with, confirmed by a person. Stays when a name on the list changes."),
  ref("vendor", "hoa_vendors", "SET NULL", "The vendor this payment is with, confirmed by a person."),
  ref("party_by", "directus_users", "SET NULL", "Who confirmed the unit or vendor."),
  when("party_at", "timestamp", "When the unit or vendor was confirmed."),
];

async function addFields(collection: string, fields: Field[], have: Set<string>, related: Set<string>) {
  for (const { to, onDelete, ...f } of fields) {
    if (!have.has(f.field)) {
      await post(`/fields/${collection}`, f);
      console.log(`✅ ${collection}.${f.field}`);
    }
    if (to && !related.has(f.field)) {
      await post("/relations", { collection, field: f.field, related_collection: to, schema: { on_delete: onDelete } });
      console.log(`✅ ${collection}.${f.field} → ${to}`);
    }
  }
}
const relationsOf = (all: any[], collection: string) => all.filter((r) => r.collection === collection);

async function main() {
  const collections = new Set(((await call("/collections")) as any[]).map((c) => c.collection));
  for (const c of [BANK, "hoa_units", "hoa_vendors", "hoa_organizations"]) if (!collections.has(c)) throw new Error(`${c} is missing${c === BANK ? "; run create:bank first" : ""}`);
  const relations: any[] = await call("/relations");
  const bankNow: any[] = await call(`/fields/${BANK}`);
  const namesNow: any[] = collections.has(NAMES) ? await call(`/fields/${NAMES}`) : [];
  const gaps = (fields: Field[], now: any[], collection: string) => {
    const have = new Set(now.map((f) => f.field));
    const related = new Set(relationsOf(relations, collection).map((r) => r.field));
    return { have, related, todo: fields.filter((f) => !have.has(f.field) || (f.to && !related.has(f.field))) };
  };
  const names = gaps(NAME_FIELDS, namesNow, NAMES);
  const bank = gaps(BANK_FIELDS, bankNow, BANK);
  const line = (f: Field) => `   ${f.field} (${f.type})${f.to ? ` → ${f.to}, ${f.onDelete}` : ""}`;

  console.log(collections.has(NAMES) ? `${NAMES}: the collection is there` : `${NAMES}: create the collection`);
  console.log(names.todo.length ? names.todo.map(line).join("\n") : "   every field is there");
  console.log(`${BANK}: ${bank.todo.length ? `add\n${bank.todo.map(line).join("\n")}` : "every field is there"}`);
  if (!names.todo.length && !bank.todo.length) return;
  if (!APPLY) return console.log("\nDry run: nothing written. Add --apply --backup <new file.json> to write.");

  writeFileSync(BACKUP!, JSON.stringify({ fields: { [BANK]: bankNow, [NAMES]: namesNow }, relations: relationsOf(relations, BANK) }, null, 2), { flag: "wx" });
  console.log(`Saved the fields and relations as they are to ${BACKUP}`);
  if (!collections.has(NAMES)) {
    await post("/collections", {
      collection: NAMES,
      meta: { icon: "badge", hidden: true, display_template: "{{name}}", note: "Names a unit or vendor goes by at the bank. Ended, never deleted. Read and written only through /api/org/payment-names." },
      schema: { name: NAMES },
      fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
    });
    console.log(`✅ ${NAMES}`);
  }
  await addFields(NAMES, NAME_FIELDS, names.have, names.related);
  await addFields(BANK, BANK_FIELDS, bank.have, bank.related);

  const [after, rel]: [any[], any[]] = [await call(`/fields/${BANK}`), await call("/relations")];
  const lost = bankNow.map((f) => f.field).filter((f) => !after.some((a) => a.field === f));
  const unlinked = [...relationsOf(relations, BANK).map((r) => r.field), ...BANK_FIELDS.filter((f) => f.to).map((f) => f.field)].filter((f) => !relationsOf(rel, BANK).some((r) => r.field === f && r.schema));
  const made = await call(`/fields/${NAMES}`);
  if (lost.length || unlinked.length || NAME_FIELDS.some((f) => !made.some((m: any) => m.field === f.field))) throw new Error(`Not as expected; check Directus (${[...lost, ...unlinked].join(", ")})`);
  console.log("Checked: every earlier field and link is still there, and the new ones too.");
}

main().catch((e) => {
  console.error("❌", e.message ?? e);
  process.exit(1);
});
