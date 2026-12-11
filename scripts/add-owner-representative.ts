/**
 * The owner's representative on a unit link (core/shared/members/residency.ts):
 * someone who acts for a unit's owner without being one.
 *
 *   hoa_member_units.can_vote       boolean, default false: may cast the unit's one vote
 *   hoa_member_units.authorized_by  string: the owner who authorized them
 *   hoa_member_units.authorized_on  date: when
 *   hoa_member_units.can_manage_billing  boolean, default false: may see and pay the owner's charges for the unit
 *   hoa_member_units.acts_as        string: property_manager | family | attorney, for the label
 *   hoa_member_units.member_type    gains the dropdown choice "representative"
 *
 * Additive: no row, rule or existing field's data changes. Apply it BEFORE the
 * code that reads the fields is deployed: the decision, Payments, directory and
 * Members pages name them, and Directus refuses a read that names a field it lacks.
 *
 *   pnpm add:owner-representative             the dry run, and the default
 *   pnpm add:owner-representative --apply --backup <new file.json>
 *       saves the collection's fields as they are to the file, then writes
 *
 * Idempotent. To undo: delete the fields it added and restore `member_type`'s
 * options from the backup.
 */
import { writeFileSync } from "node:fs";

const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
const at = process.argv.indexOf("--backup");
const BACKUP = at === -1 ? undefined : process.argv[at + 1];
const COLLECTION = "hoa_member_units";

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
  return ((await res.json()) as { data?: any }).data;
}

const FIELDS = [
  {
    field: "can_vote",
    type: "boolean",
    schema: { is_nullable: true, default_value: false },
    meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note: "Owner's representative only: may cast this unit's one vote. Off until the board turns it on." },
  },
  {
    field: "authorized_by",
    type: "string",
    schema: { is_nullable: true, max_length: 255 },
    meta: { interface: "input", width: "half", note: "Owner's representative only: the owner who authorized them." },
  },
  {
    field: "authorized_on",
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "Owner's representative only: the day the owner authorized them." },
  },
  {
    field: "can_manage_billing",
    type: "boolean",
    schema: { is_nullable: true, default_value: false },
    meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note: "Owner's representative only: may see and pay this unit's owner's charges. Off until the board turns it on." },
  },
  {
    field: "acts_as",
    type: "string",
    schema: { is_nullable: true, max_length: 32 },
    meta: {
      interface: "select-dropdown",
      width: "half",
      options: {
        allowNone: true,
        choices: [
          { text: "Property manager", value: "property_manager" },
          { text: "Family member", value: "family" },
          { text: "Attorney", value: "attorney" },
        ],
      },
      note: "Owner's representative only: what they are to the owner. A label; it grants nothing.",
    },
  },
];

async function main() {
  const now: any[] = await call(`/fields/${COLLECTION}`);
  const have = new Set(now.map((f) => f.field));
  const missing = FIELDS.filter((f) => !have.has(f.field));
  const type = now.find((f) => f.field === "member_type");
  if (!type) throw new Error("hoa_member_units.member_type is missing; run add:unit-link-residency first");
  const choices: Array<{ text: string; value: string }> = type.meta?.options?.choices ?? [];
  const needsChoice = !choices.some((c) => c.value === "representative");

  console.log(`${COLLECTION}: ${missing.length ? `add ${missing.map((f) => `${f.field} (${f.type})`).join(", ")}` : "every field is there"}`);
  console.log(`member_type choices: ${needsChoice ? `${choices.map((c) => c.value).join(", ")} + representative` : "representative is there"}`);
  if (!missing.length && !needsChoice) return;
  if (!APPLY) return console.log("\nDry run: nothing written. Add --apply --backup <new file.json> to write.");

  writeFileSync(BACKUP!, JSON.stringify(now, null, 2), { flag: "wx" });
  console.log(`Saved the fields as they are to ${BACKUP}`);
  for (const f of missing) {
    await call(`/fields/${COLLECTION}`, { method: "POST", body: JSON.stringify(f) });
    console.log(`✅ ${f.field}`);
  }
  if (needsChoice) {
    const options = { ...type.meta.options, choices: [...choices, { text: "Owner's representative", value: "representative" }] };
    await call(`/fields/${COLLECTION}/member_type`, { method: "PATCH", body: JSON.stringify({ meta: { options } }) });
    console.log("✅ member_type offers representative");
  }
  const after: any[] = await call(`/fields/${COLLECTION}`);
  const lost = now.map((f) => f.field).filter((f) => !after.some((a) => a.field === f));
  if (lost.length || FIELDS.some((f) => !after.some((a) => a.field === f.field))) throw new Error("The fields are not as expected; check Directus");
  console.log("Checked: every earlier field is still there, and the new ones too.");
}

main().catch((e) => {
  console.error("❌", e.message ?? e);
  process.exit(1);
});
