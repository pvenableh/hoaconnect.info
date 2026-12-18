/**
 * The bank learner's records (docs/spec-bank-learner.md §9).
 *
 *   bank_transactions.payee_key            string(120), indexed: the row's payee (§2)
 *   bank_transactions.learned              string(300): the answer the row last taught (§3.2)
 *   payee_memory                           new collection (§3.1)
 *   hoa_organizations.bank_learner_ai      off | ask | auto, default off
 *   hoa_organizations.bank_learner_ai_cap  credits a month, default 300
 *   bank_row_lines.suggested_from          gains the choice "pack" (§4)
 *
 * Additive: no row, rule or existing field changes. No permissions: no Directus
 * policy names any of these; all access is by route with the app's token.
 *
 *   pnpm add:bank-learner              the dry run, and the default
 *   pnpm add:bank-learner --apply --backup <new file.json>
 *       saves the two existing collections' fields and relations, then writes
 *
 * Idempotent. Then: pnpm generate:types and pnpm snapshot:layout. To undo:
 * delete the collection and the four fields it added.
 */
import { writeFileSync } from "node:fs";

const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
const at = process.argv.indexOf("--backup");
const BACKUP = at === -1 ? undefined : process.argv[at + 1];
const MEMORY = "payee_memory";
const BANK = "bank_transactions";
const LINES = "bank_row_lines";
const PACK_CHOICE = { value: "pack", text: "Vendor pack" };
const ORGS = "hoa_organizations";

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
const str = (field: string, max_length: number, note: string, schema: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): Field => ({
  field, type: "string",
  schema: { is_nullable: true, max_length, ...schema },
  meta: { interface: "input", width: "half", note, ...meta },
});
const required = (field: string, max_length: number, note: string, schema: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): Field =>
  str(field, max_length, note, { is_nullable: false, ...schema }, { required: true, ...meta });
const choices = (...values: string[]) => ({ interface: "select-dropdown", options: { choices: values.map((v) => ({ text: v, value: v })) } });
const integer = (field: string, default_value: number, note: string): Field => ({
  field, type: "integer",
  schema: { is_nullable: false, default_value },
  meta: { interface: "input", width: "half", note },
});
const json = (field: string, note: string): Field => ({
  field, type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", width: "full", special: ["cast-json"], options: { language: "json" }, note },
});
const when = (field: string, note?: string, special?: string[]): Field => ({
  field, type: "timestamp",
  schema: { is_nullable: true },
  meta: { interface: "datetime", width: "half", ...(special ? { special, readonly: true, hidden: true } : {}), ...(note ? { note } : {}) },
});

const MEMORY_FIELDS: Field[] = [
  {
    field: "organization", type: "uuid", to: ORGS, onDelete: "CASCADE",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", width: "half", required: true },
  },
  required("payee_key", 120, "The payee, in its comparable form."),
  required("direction", 3, "Money out or in.", {}, choices("out", "in")),
  required("key", 180, "organization:direction:payee_key. Set by the app.", { is_unique: true }),
  str("label", 200, "The payee as last seen."),
  json("answers", "What people answered, with counts."),
  integer("total", 0, "Rows a person tagged."),
  when("last_tagged_at"),
  when("last_corrected_at", "When a person last changed the leading answer."),
  json("assistant", "The assistant's guess. Not evidence."),
  when("ai_checked_at", "The assistant has looked at this payee."),
  when("date_created", undefined, ["date-created"]),
  when("date_updated", undefined, ["date-updated"]),
];
const BANK_FIELDS: Field[] = [
  str("payee_key", 120, "The payee, in its comparable form. Set by the app.", { is_indexed: true }, { readonly: true }),
  str("learned", 300, "The answer this row last taught the payee memory. Set by the app.", {}, { readonly: true }),
];
const ORG_FIELDS: Field[] = [
  str("bank_learner_ai", 8, "Whether the assistant looks at payees not seen before.", { is_nullable: false, default_value: "off" }, choices("off", "ask", "auto")),
  integer("bank_learner_ai_cap", 300, "Most AI credits a month the bank learner may use."),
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
  for (const c of [BANK, ORGS]) if (!collections.has(c)) throw new Error(`${c} is missing`);
  const relations: any[] = await call("/relations");
  const bankNow: any[] = await call(`/fields/${BANK}`);
  const orgsNow: any[] = await call(`/fields/${ORGS}`);
  const memoryNow: any[] = collections.has(MEMORY) ? await call(`/fields/${MEMORY}`) : [];
  const suggestedFrom: any = await call(`/fields/${LINES}/suggested_from`);
  const choicesNow: Array<{ value: string; text: string }> = suggestedFrom?.meta?.options?.choices ?? [];
  const needPack = !choicesNow.some((c) => c.value === PACK_CHOICE.value);
  const gaps = (fields: Field[], now: any[], collection: string) => {
    const have = new Set(now.map((f) => f.field));
    const related = new Set(relationsOf(relations, collection).map((r) => r.field));
    return { have, related, todo: fields.filter((f) => !have.has(f.field) || (f.to && !related.has(f.field))) };
  };
  const memory = gaps(MEMORY_FIELDS, memoryNow, MEMORY);
  const bank = gaps(BANK_FIELDS, bankNow, BANK);
  const orgs = gaps(ORG_FIELDS, orgsNow, ORGS);
  const line = (f: Field) => `   + ${f.field} (${f.type})${f.to ? ` → ${f.to}, ${f.onDelete}` : ""}`;
  const report = (name: string, todo: Field[]) => console.log(`${name}: ${todo.length ? `add\n${todo.map(line).join("\n")}` : "skip, every field is there"}`);

  console.log(collections.has(MEMORY) ? `${MEMORY}: skip, the collection is there` : `${MEMORY}: create the collection`);
  report(MEMORY, memory.todo);
  report(BANK, bank.todo);
  report(ORGS, orgs.todo);
  console.log(needPack ? `${LINES}.suggested_from: add the choice pack (was ${choicesNow.map((c) => c.value).join(", ") || "none"})` : `${LINES}.suggested_from: skip, pack is there`);
  if (collections.has(MEMORY) && !memory.todo.length && !bank.todo.length && !orgs.todo.length && !needPack) return console.log("\nNothing to do.");
  if (!APPLY) return console.log("\nDry run: nothing written. Add --apply --backup <new file.json> to write.");

  writeFileSync(
    BACKUP!,
    JSON.stringify({ fields: { [BANK]: bankNow, [ORGS]: orgsNow, [MEMORY]: memoryNow, [`${LINES}.suggested_from`]: suggestedFrom }, relations: [...relationsOf(relations, BANK), ...relationsOf(relations, ORGS)] }, null, 2),
    { flag: "wx" }
  );
  console.log(`Saved the fields and relations as they are to ${BACKUP}`);
  if (!collections.has(MEMORY)) {
    await post("/collections", {
      collection: MEMORY,
      meta: { icon: "psychology", hidden: true, display_template: "{{label}}", note: "What people answered for each bank payee. Read and written only by the app's server routes." },
      schema: { name: MEMORY },
      fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
    });
    console.log(`✅ ${MEMORY}`);
  }
  await addFields(MEMORY, MEMORY_FIELDS, memory.have, memory.related);
  await addFields(BANK, BANK_FIELDS, bank.have, bank.related);
  await addFields(ORGS, ORG_FIELDS, orgs.have, orgs.related);
  if (needPack) {
    await call(`/fields/${LINES}/suggested_from`, {
      method: "PATCH",
      body: JSON.stringify({ meta: { options: { ...(suggestedFrom.meta?.options ?? {}), choices: [...choicesNow, PACK_CHOICE] } } }),
    });
    console.log(`✅ ${LINES}.suggested_from + pack`);
  }

  const rel: any[] = await call("/relations");
  const problems: string[] = [];
  for (const [collection, before, wanted] of [[BANK, bankNow, BANK_FIELDS], [ORGS, orgsNow, ORG_FIELDS], [MEMORY, memoryNow, MEMORY_FIELDS]] as const) {
    const after: any[] = await call(`/fields/${collection}`);
    for (const f of [...before.map((b) => b.field), ...wanted.map((w) => w.field)]) if (!after.some((a) => a.field === f)) problems.push(`${collection}.${f}`);
    const linked = [...relationsOf(relations, collection).filter((r) => r.schema).map((r) => r.field), ...wanted.filter((f) => f.to).map((f) => f.field)];
    for (const f of linked) if (!relationsOf(rel, collection).some((r) => r.field === f && r.schema)) problems.push(`${collection}.${f} link`);
  }
  if (problems.length) throw new Error(`Not as expected; check Directus (${problems.join(", ")})`);
  console.log("Checked: every earlier field and link is still there, and the new ones too.");
}

main().catch((e) => {
  console.error("❌", e.message ?? e);
  process.exit(1);
});
