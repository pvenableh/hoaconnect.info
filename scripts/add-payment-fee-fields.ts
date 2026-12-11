/**
 * The payment fee fields (docs/spec-payments-exact.md §2, package 1.2) and the
 * per-community test mode fields (§7, package 1.10), in one pass.
 *
 *   payment_transactions  convenience_fee   fee the owner paid on top of dues (never allocated)
 *                         absorbed_fee      fee the community bore
 *                         platform_fee      the application_fee_amount taken
 *                         stripe_fee        Stripe's cost, from the balance transaction
 *                         pending_since     set when a payment goes `processing` (1.4)
 *                         disputed          none | open | won | lost (1.4)
 *                         livemode          Stripe's livemode for the payment (1.10)
 *   hoa_organizations     convenience_fee_payer       owner | community (default owner)
 *                         convenience_fee_bank_cents  null = platform default (300)
 *                         convenience_fee_card_bps    null = platform default (300)
 *                         returned_payment_fee        null = off
 *                         payments_test_mode          Stripe test mode for this community (1.10)
 *   payment_methods       autopay_scope               dues | all (default dues)
 *                         autopay_ceiling             null = none
 *                         autopay_authorized_at       set at sign-up (Reg E 1005.10(b))
 *                         autopay_authorization_text  the exact words the owner agreed to
 *
 * `processing_fee` stays and is no longer written (decision D-C: keep). Every
 * organization on the instance is test data, so nothing is back-filled.
 * Additive only.
 *
 * Run with: pnpm add:payment-fee-fields           (dry run: reports only)
 *           pnpm add:payment-fee-fields --apply   (writes the schema)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). After --apply:
 * set PAYMENT_FEE_FIELDS=1 (the reads and writes that name these fields, the
 * test mode ones included, wait for it) and run `pnpm generate:types`. Idempotent: what exists is skipped.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

const would = (what: string) => console.log(`   🔎 would ${what}`);
const did = (what: string) => console.log(`   ✅ ${what}`);
const skip = (what: string) => console.log(`   ⏭️  ${what}`);

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

async function ensureField(collection: string, field: string, config: Record<string, unknown>): Promise<void> {
  if (await exists(`/fields/${collection}/${field}`)) return skip(`${collection}.${field} exists`);
  if (!APPLY) return would(`create ${collection}.${field}`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  did(`created ${collection}.${field}`);
}

const choices = (pairs: readonly [string, string][]) => pairs.map(([value, text]) => ({ value, text }));

const money = (note: string) => ({
  type: "decimal",
  schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 },
  meta: { interface: "input", width: "half", readonly: true, note },
});

const whole = (note: string) => ({
  type: "integer",
  schema: { is_nullable: true },
  meta: { interface: "input", width: "half", note },
});

const select = (pairs: readonly [string, string][], def: string, note: string, readonly = false) => ({
  type: "string",
  schema: { is_nullable: false, default_value: def },
  meta: { interface: "select-dropdown", display: "labels", width: "half", readonly, options: { choices: choices(pairs) }, note },
});

async function transactions(): Promise<void> {
  console.log("\n📁 payment_transactions");
  await ensureField("payment_transactions", "convenience_fee", money("Fee the owner paid on top of dues. Never allocated."));
  await ensureField("payment_transactions", "absorbed_fee", money("Fee the community bore."));
  await ensureField("payment_transactions", "platform_fee", money("The application_fee_amount taken on this payment."));
  await ensureField("payment_transactions", "stripe_fee", money("Stripe's cost, from the balance transaction."));
  await ensureField("payment_transactions", "pending_since", {
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", readonly: true, note: "Set when the payment goes processing (a bank debit in flight)." },
  });
  await ensureField(
    "payment_transactions",
    "disputed",
    select([["none", "None"], ["open", "Open"], ["won", "Won"], ["lost", "Lost"]], "none", "Dispute state, from the dispute webhooks.", true),
  );
  await ensureField("payment_transactions", "livemode", {
    type: "boolean",
    schema: { is_nullable: true },
    meta: {
      interface: "boolean",
      width: "half",
      readonly: true,
      note: "Stripe's livemode for this payment. False: a test payment, never platform revenue. Empty: written before this field.",
    },
  });
}

async function organizations(): Promise<void> {
  console.log("\n📁 hoa_organizations");
  await ensureField(
    "hoa_organizations",
    "convenience_fee_payer",
    select([["owner", "Owner"], ["community", "The association"]], "owner", "Who pays the online processing fee. The community sets this."),
  );
  await ensureField("hoa_organizations", "convenience_fee_bank_cents", whole("Flat fee on a bank payment, in cents. Empty: platform default (300). Platform operator only."));
  await ensureField("hoa_organizations", "convenience_fee_card_bps", whole("Percent fee on a card, in basis points. Empty: platform default (300). Platform operator only."));
  await ensureField("hoa_organizations", "returned_payment_fee", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 },
    meta: { interface: "input", width: "half", note: "Charged when a payment is returned. Empty: off." },
  });
  await ensureField("hoa_organizations", "payments_test_mode", {
    type: "boolean",
    schema: { is_nullable: false, default_value: false },
    meta: {
      interface: "boolean",
      width: "half",
      readonly: true,
      note: "Stripe runs in test mode for this community. Platform operator only, through the ops console.",
    },
  });
}

async function methods(): Promise<void> {
  console.log("\n📁 payment_methods");
  await ensureField("payment_methods", "autopay_scope", select([["dues", "Dues only"], ["all", "All charges"]], "dues", "What autopay may pay."));
  await ensureField("payment_methods", "autopay_ceiling", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 },
    meta: { interface: "input", width: "half", note: "The most one autopay charge may be. Empty: none." },
  });
  await ensureField("payment_methods", "autopay_authorized_at", {
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", readonly: true, note: "When the owner authorized autopay (Reg E 1005.10(b))." },
  });
  await ensureField("payment_methods", "autopay_authorization_text", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", readonly: true, note: "The exact words the owner agreed to; emailed as their copy." },
  });
}

async function main(): Promise<void> {
  console.log(`🚀 add-payment-fee-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
  console.log(`📡 ${DIRECTUS_URL}`);
  await transactions();
  await organizations();
  await methods();
  console.log(`\n✅ Done.${APPLY ? " Next: set PAYMENT_FEE_FIELDS=1, then pnpm generate:types" : ""}`);
}

main().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
