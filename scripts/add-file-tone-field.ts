/**
 * Adds `directus_files.tone` (docs/plan-liquid-glass-v2.md, P3): "light" or
 * "dark", measured from the photo at upload (core/server/utils/image-optimize.ts
 * `imageTone`) so floating controls can adapt over it. Nullable: a file with no
 * tone (not an image, or not measured yet) means "unknown".
 *
 * Readable wherever the file is: the community policies read directus_files with
 * fields ["*"], and the public grant lists its fields (PUBLIC_FILES_FIELDS) so it
 * is left out of it on purpose. Only the app's server routes write it.
 *
 *   pnpm add:file-tone-field -- --dry-run   # say what would change, write nothing
 *   pnpm add:file-tone-field                # create the field
 *
 * Idempotent: an existing string field is left alone (another type aborts).
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout` (batched
 * reads drop fields the snapshot does not know), then
 * `pnpm backfill:file-tone` (dry run) and `pnpm backfill:file-tone -- --write`.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const COLLECTION = "directus_files";
const FIELD = "tone";

const definition = {
  field: FIELD,
  type: "string",
  schema: { is_nullable: true, default_value: null, max_length: 5 },
  meta: {
    interface: "select-dropdown",
    options: {
      choices: [
        { text: "Light", value: "light" },
        { text: "Dark", value: "dark" },
      ],
    },
    display: "labels",
    note: "How bright the photo is where floating controls sit (top and bottom thirds). Measured at upload; null = unknown. Written only by the app's server routes.",
    readonly: true,
    hidden: false,
    width: "half",
    group: null,
  },
};

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** True when the field is already there. Throws on a different type or an odd answer. */
async function fieldExists(): Promise<boolean> {
  const existing = await directus(`/fields/${COLLECTION}/${FIELD}`);
  if (existing.status === 200) {
    const type = existing.body?.data?.type;
    if (type !== "string") throw new Error(`${COLLECTION}.${FIELD} exists with type "${type}", expected "string".`);
    return true;
  }
  if (existing.status !== 403 && existing.status !== 404) {
    throw new Error(`Unexpected answer ${existing.status} reading ${COLLECTION}.${FIELD}.`);
  }
  return false;
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);
  if (await fieldExists()) {
    console.log(`  ✓ ${COLLECTION}.${FIELD} already exists (string)`);
    return;
  }
  console.log(`POST /fields/${COLLECTION}`);
  console.log(JSON.stringify(definition, null, 2));
  if (dryRun) {
    console.log("\n(dry run) 1 field would be created. Nothing written.");
    return;
  }
  const res = await directus(`/fields/${COLLECTION}`, { method: "POST", body: JSON.stringify(definition) });
  if (res.status >= 300) throw new Error(`${res.status} creating the field: ${JSON.stringify(res.body).slice(0, 300)}`);
  if (!(await fieldExists())) throw new Error(`${COLLECTION}.${FIELD} is missing after the create.`);
  console.log(`  ✅ created ${COLLECTION}.${FIELD}`);
  console.log("\nDone. Next: pnpm generate:types && pnpm snapshot:layout, then pnpm backfill:file-tone");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
