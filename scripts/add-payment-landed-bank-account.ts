/**
 * Call 43 (docs/plan-fund-ledger.md §7): the one schema change that locks a direct payment to the bank account it was
 * first posted to. Adds ONE field, `payment_transactions.landed_bank_account` (many-to-one to `bank_accounts`,
 * nullable, on delete SET NULL), and its relation. Nothing else: no collection, no permission row, no existing field or
 * row is read or written. Only the app token writes it (no permission row grants it to anyone).
 *
 * Run with: pnpm tsx --env-file=.env scripts/add-payment-landed-bank-account.ts            (dry run: GETs only)
 *           pnpm tsx --env-file=.env scripts/add-payment-landed-bank-account.ts --apply    (writes; only on Peter's own yes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN. After the apply: pnpm generate:types, pnpm snapshot:layout.
 * Idempotent: with the field and relation present it does nothing; a field of another type stops it.
 */
const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function api(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text).data : null };
}

const FIELD = {
  field: "landed_bank_account",
  type: "uuid",
  schema: { is_nullable: true },
  meta: {
    interface: "select-dropdown-m2o",
    special: ["m2o"],
    display: "related-values",
    width: "half",
    note: "G4 (call 43): the bank account a direct payment (Zelle, ACH, wire) was first posted to. Saved by the ledger writer, never by a person; later setting changes do not move it. Server token only.",
  },
};

const main = async () => {
  console.log(`🚀 add payment_transactions.landed_bank_account${APPLY ? "" : " (dry run: nothing is written)"}`);
  let changes = 0;
  const have = await api("/fields/payment_transactions/landed_bank_account");
  if (have.status === 200) {
    if (have.data?.type !== "uuid") throw new Error(`payment_transactions.landed_bank_account exists with type ${have.data?.type}; stopping.`);
    console.log("✓ field already there");
  } else if (have.status === 403 || have.status === 404) {
    console.log("+ payment_transactions.landed_bank_account (uuid, nullable)");
    if (APPLY) await api("/fields/payment_transactions", "POST", FIELD);
    changes++;
  } else throw new Error(`Unexpected HTTP ${have.status} reading the field.`);

  const rels = await api("/relations/payment_transactions/landed_bank_account");
  if (rels.status === 200 && rels.data?.related_collection === "bank_accounts") console.log("✓ relation already there");
  else if (rels.status === 200 || rels.status === 403 || rels.status === 404) {
    console.log("+ relation payment_transactions.landed_bank_account → bank_accounts (on delete SET NULL)");
    if (APPLY) await api("/relations", "POST", { collection: "payment_transactions", field: "landed_bank_account", related_collection: "bank_accounts", meta: { sort_field: null }, schema: { on_delete: "SET NULL" } });
    changes++;
  } else throw new Error(`Unexpected HTTP ${rels.status} reading the relation.`);
  console.log(changes ? `✅ ${changes} change(s) ${APPLY ? "made" : "would be made"}.` : "✓ nothing to do.");
};
main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
