/**
 * What a fund transfer means (docs/plan-payments-easy.md §15, "A transfer's
 * kind"). The command is scripts/add-fund-transfer-kind.ts; this is the work,
 * taking the Directus client as an argument so tests run it against a fake one.
 *
 *   fund_transfers.kind   fund_move (default): money changes funds, and the
 *                         cash goes with it. bank_move: a fund's own money
 *                         changes banks; no fund balance changes.
 *
 * Then the backfill: every row I Moved It wrote, known by the sentence it ends
 * its reason with, is a `bank_move`, whatever its status. Every other row
 * stays a `fund_move`. Each row is listed, so the choice can be read before
 * the apply.
 *
 * Idempotent: the field is made once and only wrong rows are written, so a
 * stopped run is finished by running it again. Run it once more after the code
 * that writes `kind` is live: until then I Moved It writes rows without one.
 * It never turns a `bank_move` back. A dry run makes GET requests only.
 */

export interface TransferKindApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH"; body?: unknown }): Promise<any>;
}

export interface TransferKindOptions {
  api: TransferKindApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const KIND_FIELD = {
  field: "kind",
  type: "string",
  schema: { is_nullable: false, default_value: "fund_move", max_length: 20 },
  meta: {
    interface: "select-dropdown",
    display: "labels",
    width: "half",
    note: "fund_move: money changes funds. bank_move: a fund's own money changes banks, and no fund balance changes.",
    options: {
      choices: [
        { value: "fund_move", text: "Between funds" },
        { value: "bank_move", text: "Between banks only" },
      ],
    },
  },
} as const;

/**
 * How I Moved It ended its reason before `kind` existed: "… Moved at the bank
 * Dec 9." Kept here, not imported: the app drops it once rows carry a kind.
 */
const MOVED_AT_BANK = /(^|\.\s)Moved at the bank [A-Z][a-z]{2} \d{1,2}\.$/;

/** True for a row I Moved It wrote. It always set the day, and never `bank_pair`. */
export const writtenByIMovedIt = (t: { source?: string | null; reason?: string | null; date?: string | null }): boolean =>
  t.source !== "bank_pair" && !!t.date && MOVED_AT_BANK.test(String(t.reason ?? "").trim());

export async function runFundTransferKind({ api, apply, log = console.log }: TransferKindOptions): Promise<{ changes: string[] }> {
  const changes: string[] = [];
  const change = async (what: string, run: () => Promise<unknown>) => {
    changes.push(what);
    if (!apply) return log(`   🔎 would ${what}`);
    await run();
    log(`   ✅ ${what}`);
  };

  // ── What is there (before any write) ───────────────────────────────────────
  const fields: any[] = (await api("/fields/fund_transfers")) ?? [];
  const problems: string[] = [];
  for (const f of ["reason", "source", "date", "status"]) {
    if (!fields.some((r) => r.field === f)) problems.push(`fund_transfers.${f} does not exist`);
  }
  const current = fields.find((r) => r.field === "kind");
  if (current && current.type !== "string") problems.push(`fund_transfers.kind exists as "${current.type}", expected "string"`);
  const rules: any[] = (await api(`/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _eq: "fund_transfers" } }))}&fields=id,action,policy.name,policy.admin_access&limit=-1`)) ?? [];
  for (const r of rules.filter((r) => !r.policy?.admin_access)) {
    problems.push(`fund_transfers is server-only but ${r.policy?.name ?? "a policy"} has ${r.action} on it (permission #${r.id})`);
  }
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── The field ──────────────────────────────────────────────────────────────
  log("\n📁 fund_transfers");
  if (current) log("   ⏭️  fund_transfers.kind exists");
  else {
    await change("create fund_transfers.kind (string, choices fund_move/bank_move, not null, default fund_move)", () =>
      api("/fields/fund_transfers", { method: "POST", body: KIND_FIELD }),
    );
    if (apply) await api("/utils/cache/clear", { method: "POST" });
  }

  // ── The rows ───────────────────────────────────────────────────────────────
  log("\n📝 Rows");
  const hasKind = !!current || apply;
  const rows: any[] =
    (await api(`/items/fund_transfers?fields=id,amount,status,date,source,reason,organization.name,from_fund.name,to_fund.name${hasKind ? ",kind" : ""}&sort=organization,date_created&limit=-1`)) ?? [];
  const count = { fund_move: 0, bank_move: 0 };
  for (const t of rows) {
    const now = t.kind ?? (hasKind ? null : "fund_move");
    const kind: "fund_move" | "bank_move" = now === "bank_move" || writtenByIMovedIt(t) ? "bank_move" : "fund_move";
    count[kind]++;
    const what = `${t.organization?.name ?? "?"}: $${Number(t.amount).toFixed(2)} ${t.from_fund?.name ?? "?"} to ${t.to_fund?.name ?? "?"}, ${t.status}, ${t.source ?? "manual"}, "${String(t.reason ?? "").trim()}" (${t.id})`;
    if (now === kind) log(`   ⏭️  ${kind}: ${what}`);
    else await change(`set ${kind}: ${what}`, () => api(`/items/fund_transfers/${t.id}`, { method: "PATCH", body: { kind } }));
  }
  log(`   ${rows.length} transfers: ${count.bank_move} bank_move, ${count.fund_move} fund_move`);

  return { changes };
}
