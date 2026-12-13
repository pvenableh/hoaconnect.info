/**
 * PB.9a's one schema change (docs/spec-past-books.md §15 PB.9a): dues billed
 * as monthly installments. The command is scripts/add-installment-fields.ts;
 * this is the work, taking the Directus client as an argument so tests run it
 * against a fake one.
 *
 *   payment_schedules.bill_monthly  boolean, not null, default false: the
 *                                   schedule's period amount (a quarter's, a
 *                                   year's) billed as monthly installments.
 *   past_rates.frequency            gains the choices quarterly_monthly and
 *                                   yearly_monthly (a dropdown's choices; the
 *                                   column is a string already).
 *
 * Idempotent: every step reads what is there first and skips what exists. A
 * dry run makes GET requests only. A field there already as another type stops
 * the run before any write. No policy is made or changed: schedules are written
 * by the routes and the worker with the server token.
 */

export interface InstallmentApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface InstallmentOptions {
  api: InstallmentApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface InstallmentResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const BILL_MONTHLY_FIELD = {
  field: "bill_monthly",
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: {
    interface: "boolean",
    special: ["cast-boolean"],
    width: "half",
    note: "Bill the period's amount (a quarter's, a year's) as monthly installments that add up exactly; the extra cents in the last month (PB.9a).",
  },
} as const;

type Choice = { value: string; text: string };

export const INSTALLMENT_CHOICES: readonly Choice[] = [
  { value: "quarterly_monthly", text: "Quarterly, billed monthly" },
  { value: "yearly_monthly", text: "Yearly, billed monthly" },
];

export async function runInstallmentFields({ api, apply, log = console.log }: InstallmentOptions): Promise<InstallmentResult> {
  const changes: string[] = [];
  const change = async (what: string, run: () => Promise<unknown>) => {
    changes.push(what);
    if (!apply) return log(`   🔎 would ${what}`);
    await run();
    log(`   ✅ ${what}`);
  };
  const skip = (what: string) => log(`   ⏭️  ${what}`);
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];

  // ── What is there (before any write) ───────────────────────────────────────
  const collections = new Set((await list("/collections")).map((c) => c.collection));
  const fieldRows = await list("/fields");
  const fieldOf = (c: string, f: string) => fieldRows.find((r) => r.collection === c && r.field === f);
  const policies = await list("/policies?fields=id,name,admin_access&limit=-1");
  const admin = new Set(policies.filter((p) => p.admin_access).map((p) => String(p.id)));
  const policyName = (id: unknown) => policies.find((p) => String(p.id) === String(id))?.name ?? (id == null ? "public" : String(id));
  const rules = (
    await list(`/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _eq: "payment_schedules" } }))}&fields=id,policy,collection,action,fields&limit=-1`)
  ).filter((r) => !admin.has(String(r.policy?.id ?? r.policy)));

  const problems: string[] = [];
  if (!collections.has("payment_schedules")) problems.push("payment_schedules does not exist");
  const current = fieldOf("payment_schedules", BILL_MONTHLY_FIELD.field);
  if (current && current.type !== BILL_MONTHLY_FIELD.type) {
    problems.push(`payment_schedules.${BILL_MONTHLY_FIELD.field} exists as "${current.type}", expected "${BILL_MONTHLY_FIELD.type}"`);
  }
  const frequency = fieldOf("past_rates", "frequency");
  if (!frequency) problems.push("past_rates.frequency does not exist (run pnpm add:past-books first)");
  else if (frequency.type !== "string") problems.push(`past_rates.frequency exists as "${frequency.type}", expected "string"`);
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── Who could write it (read only: no policy is made or changed) ───────────
  log("\n🔒 Permissions on payment_schedules (none changed)");
  const writes = rules.filter((r) => r.action !== "read");
  if (!writes.length) skip("no non-admin policy creates, updates or deletes schedules: the routes and the worker write bill_monthly");
  for (const r of writes) log(`   ⚠️  ${policyName(r.policy?.id ?? r.policy)} has ${r.action} on payment_schedules (#${r.id}) — left as it is`);
  skip(`${rules.filter((r) => r.action === "read").length} read rule(s) kept as they are`);

  // ── The field ──────────────────────────────────────────────────────────────
  log("\n📁 payment_schedules");
  if (current) skip(`payment_schedules.${BILL_MONTHLY_FIELD.field} exists`);
  else {
    await change(`create payment_schedules.${BILL_MONTHLY_FIELD.field} (boolean, not null, default false)`, () =>
      api("/fields/payment_schedules", { method: "POST", body: BILL_MONTHLY_FIELD }),
    );
  }

  // ── The past rates' choices ────────────────────────────────────────────────
  log("\n📁 past_rates.frequency choices");
  const have: Choice[] = frequency!.meta?.options?.choices ?? [];
  const missing = INSTALLMENT_CHOICES.filter((c) => !have.some((h) => h.value === c.value));
  if (!missing.length) skip("past_rates.frequency has quarterly_monthly and yearly_monthly");
  else {
    await change(`add choice(s) ${missing.map((c) => c.value).join(", ")} to past_rates.frequency (was ${have.map((c) => c.value).join(", ") || "none"})`, () =>
      api("/fields/past_rates/frequency", {
        method: "PATCH",
        body: { meta: { options: { ...(frequency!.meta?.options ?? {}), choices: [...have, ...missing] } } },
      }),
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
