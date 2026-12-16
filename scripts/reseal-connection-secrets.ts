/**
 * Rotate the connections key (docs/spec-connections.md, "Encryption"):
 * reseal every sealed value that was not sealed with the current key:
 * hoa_connections.secret, and the phone line's sub-account tokens
 * (phone_accounts.twilio_subaccount_token, docs/spec-phone-line.md decision 12).
 *
 * Rotation, in each environment:
 *   1. Set CONNECTIONS_SECRET_KEY_PREVIOUS to the old key and
 *      CONNECTIONS_SECRET_KEY to a new one (openssl rand -base64 32); deploy.
 *      Both keys open rows; new seals use the new key.
 *   2. pnpm reseal:connections --dry-run   (counts only)
 *      pnpm reseal:connections             (reseals; idempotent)
 *   3. When it reports 0 left, remove CONNECTIONS_SECRET_KEY_PREVIOUS; deploy.
 *
 * Reads and writes with the admin static token. Prints counts and row ids,
 * never a key, a sealed value or a credential. A row that opens with neither
 * key is reported and left as it is (an admin replaces its credentials).
 *
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN, CONNECTIONS_SECRET_KEY
 * (and CONNECTIONS_SECRET_KEY_PREVIOUS while rotating).
 */
import {
  ConnectionSecretsError,
  connectionKeysFrom,
  resealSecret,
  type ConnectionKeys,
} from "../core/server/utils/connection-secrets";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");
const PAGE_SIZE = 200;

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

/** Where sealed values live. Each has a `key_version` column and an `organization`. */
const TARGETS = [
  { collection: "hoa_connections", field: "secret" },
  { collection: "phone_accounts", field: "twilio_subaccount_token" },
] as const;
type Target = (typeof TARGETS)[number];

interface Row {
  id: string;
  organization: string;
  sealed: string;
  key_version: number | null;
}

async function directus(endpoint: string, options: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint.split("?")[0]}`);
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Rows not sealed with the current key, paged by id. */
async function* staleRows(target: Target, keys: ConnectionKeys): AsyncGenerator<Row[]> {
  const filter = JSON.stringify({ _and: [{ [target.field]: { _nnull: true } }, { key_version: { _neq: keys.current.version } }] });
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({
      filter,
      fields: `id,organization,${target.field},key_version`,
      sort: "id",
      limit: String(PAGE_SIZE),
      page: String(page),
    });
    const body = await directus(`/items/${target.collection}?${q}`);
    const rows = ((body?.data ?? []) as Array<Record<string, any>>).map((r) => ({ id: r.id, organization: r.organization, sealed: r[target.field], key_version: r.key_version }) as Row);
    if (!rows.length) return;
    yield rows;
    if (rows.length < PAGE_SIZE) return;
  }
}

async function main(): Promise<void> {
  let keys: ConnectionKeys;
  try {
    keys = connectionKeysFrom(process.env.CONNECTIONS_SECRET_KEY, process.env.CONNECTIONS_SECRET_KEY_PREVIOUS);
  } catch (e) {
    console.error("❌", e instanceof ConnectionSecretsError ? e.message : "The connections keys could not be read.");
    process.exit(1);
  }
  console.log(`🔑 Reseal connection secrets${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`   current key version ${keys.current.version}${keys.previous ? `, previous ${keys.previous.version}` : ", no previous key"}`);

  let resealed = 0;
  let current = 0;
  const failed: string[] = [];
  for (const target of TARGETS) {
    // Collect first, then write: writing while paging a filter the writes change
    // would skip rows.
    const rows: Row[] = [];
    for await (const page of staleRows(target, keys)) rows.push(...page);

    for (const row of rows) {
      try {
        const next = resealSecret(row.sealed, row.organization, keys);
        if (!next) {
          // Sealed with the current key but key_version disagrees: fix the column.
          current++;
          if (!DRY_RUN) await directus(`/items/${target.collection}/${row.id}`, { method: "PATCH", body: JSON.stringify({ key_version: keys.current.version }) });
          continue;
        }
        resealed++;
        if (DRY_RUN) continue;
        await directus(`/items/${target.collection}/${row.id}`, {
          method: "PATCH",
          body: JSON.stringify({ [target.field]: next.sealed, key_version: next.keyVersion }),
        });
      } catch (e) {
        const why = e instanceof ConnectionSecretsError ? e.reason : "write_failed";
        failed.push(`${target.collection} ${row.id} (${why})`);
      }
    }
  }

  const verb = DRY_RUN ? "would reseal" : "resealed";
  console.log(`   ${verb} ${resealed}; key_version corrected on ${current}`);
  if (failed.length) {
    console.log(`   ⚠️  ${failed.length} did not open with either key; left as they are (an admin replaces the credentials):`);
    for (const f of failed) console.log(`      ${f}`);
  }
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done.");
  if (failed.length) process.exitCode = 2;
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
