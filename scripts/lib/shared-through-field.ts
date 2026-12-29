/**
 * Sharing past years by month (package YP.4, docs/spec-finance-year-parts.md §6).
 * The command is scripts/add-shared-through.ts; this is the work, taking the
 * Directus client as an argument so tests run it against a fake one.
 *
 * Adds ONE field, `past_years.shared_through`. No row is written and no
 * permission row is made: `past_years` is server token only. It also lists the
 * years that are shared but not closed. Idempotent; a dry run makes GET
 * requests only. Nothing is written if the field exists with another shape, the
 * collection is missing, or a non-admin policy already names it.
 */
export interface SharedThroughApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST"; body?: unknown }): Promise<any>;
}

export interface SharedThroughOptions {
  api: SharedThroughApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const SHARED_THROUGH = {
  field: "shared_through",
  type: "string",
  schema: { is_nullable: true, max_length: 7, default_value: null },
  meta: {
    interface: "input",
    width: "half",
    note: "The last month owners see, YYYY-MM. Empty on a shared year: all of it.",
  },
};

export interface SharedYear {
  id: string;
  year: number;
  source: string | null;
  state: string | null;
  organization: { id: string; name: string | null } | null;
}

export interface SharedThroughResult {
  /** Writes made, or that would be made. */
  changes: string[];
  /** Every year owners can see today. */
  shared: SharedYear[];
  /** Shared years that are not closed (spec §6): missing from Finances today. */
  sharedNotClosed: SharedYear[];
}

export async function runSharedThroughField({ api, apply, log = console.log }: SharedThroughOptions): Promise<SharedThroughResult> {
  const changes: string[] = [];
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];

  // ── What is there (before any write) ───────────────────────────────────────
  const collections = (await list("/collections")).map((c) => c.collection);
  if (!collections.includes("past_years")) throw new Error("Stopped, nothing written: past_years does not exist");

  const current = (await list("/fields/past_years")).find((f) => f.field === SHARED_THROUGH.field);
  if (current && (current.type !== SHARED_THROUGH.type || current.schema?.max_length !== SHARED_THROUGH.schema.max_length)) {
    throw new Error(
      `Stopped, nothing written: past_years.shared_through exists as "${current.type}" (${current.schema?.max_length}), expected "string" (7)`
    );
  }

  const policies = await list("/policies?fields=id,name,admin_access&limit=-1");
  const rules = await list(
    `/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _eq: "past_years" } }))}&fields=id,policy,action&limit=-1`
  );
  const open = rules.filter((r) => !policies.find((p) => p.id === (r.policy?.id ?? r.policy))?.admin_access);
  if (open.length) {
    throw new Error(`Stopped, nothing written: past_years is server-only but has permission(s) ${open.map((r) => `#${r.id} ${r.action}`).join(", ")}`);
  }

  // ── Years already shared (read only) ───────────────────────────────────────
  const filter = encodeURIComponent(JSON.stringify({ _and: [{ shared_at: { _nnull: true } }, { unshared_at: { _null: true } }] }));
  const shared: SharedYear[] = await list(
    `/items/past_years?filter=${filter}&fields=id,year,source,state,organization.id,organization.name&sort=organization,year&limit=-1`
  );
  const sharedNotClosed = shared.filter((y) => y.state !== "closed");
  const name = (y: SharedYear) => `${y.organization?.name ?? y.organization?.id ?? "?"} ${y.year} (${y.source ?? "?"}, ${y.state ?? "?"})`;

  log(`\n👁️  Shared years: ${shared.length}. None is written.`);
  for (const y of shared) log(`   • ${name(y)}`);
  if (sharedNotClosed.length) {
    log(`\n⚠️  Shared but not closed: ${sharedNotClosed.length}. If one is a real community, stop.`);
    for (const y of sharedNotClosed) log(`   • ${name(y)}`);
  } else log("✅ No year is shared but not closed.");

  // ── The field ──────────────────────────────────────────────────────────────
  log("\n📁 past_years");
  if (current) log("   ⏭️  past_years.shared_through exists");
  else {
    const what = "create past_years.shared_through (string 7, nullable, default null)";
    changes.push(what);
    if (!apply) log(`   🔎 would ${what}`);
    else {
      await api("/fields/past_years", { method: "POST", body: SHARED_THROUGH });
      await api("/utils/cache/clear", { method: "POST" });
      log(`   ✅ ${what}`);
    }
  }

  return { changes, shared, sharedNotClosed };
}
