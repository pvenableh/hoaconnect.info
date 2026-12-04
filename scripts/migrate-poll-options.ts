/**
 * Poll options to rows (docs/spec-decisions.md, "Migration").
 *
 * For every poll:
 *  - each JSON option `{ id, label }` becomes a `hoa_poll_options` row: `key` is
 *    the JSON `id` (what its votes' `option_id` and the ledger tally already
 *    carry), the row id is `decisionOptionId(poll, key)`, `sort` is its place;
 *  - `kind` is set to `poll` where it is empty;
 *  - `opened_at` is backfilled from `date_created` for open and closed polls.
 * Votes keep their `user` and `option_id`; nothing else is touched. The JSON
 * `options` field stays until step 6 removes it.
 *
 * Keys are unique within a poll, not across polls (two test polls both use
 * `o1`, `o2`), which is why the key is a column and not the primary key.
 *
 * Run with: pnpm migrate:poll-options   (add --dry-run to report only)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN, and the decisions schema
 *           (pnpm create:decisions). A dry run works before it, reporting
 *           every row as new.
 * Idempotent: an option row that exists is left as it is; a field already set
 *             is not overwritten.
 */
import { decisionOptionId } from "../core/server/utils/decision-ids";
import { MAX_OPTION_KEY_LENGTH, MAX_OPTION_LABEL_LENGTH } from "../core/shared/decisions/records";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`HTTP ${response.status}: ${error}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

interface PollRow {
  id: string;
  title?: string | null;
  status?: string | null;
  organization?: string | null;
  options?: unknown;
  date_created?: string | null;
  kind?: string | null;
  opened_at?: string | null;
}

interface PlannedOption {
  id: string;
  key: string;
  poll: string;
  organization: string;
  sort: number;
  label: string;
}

/** A poll's JSON options as rows, with what was dropped and why. */
function plannedOptions(poll: PollRow): { rows: PlannedOption[]; problems: string[] } {
  const raw = Array.isArray(poll.options) ? poll.options : [];
  const rows: PlannedOption[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(poll.options)) problems.push("options is not a list");
  raw.forEach((o: any) => {
    const key = String(o?.id ?? "").trim();
    let label = String(o?.label ?? "").trim();
    if (!key) return problems.push(`an option with no id (${JSON.stringify(o)}) is skipped`);
    if (key.length > MAX_OPTION_KEY_LENGTH) return problems.push(`option ${key} has an id over ${MAX_OPTION_KEY_LENGTH} characters and is skipped`);
    if (seen.has(key)) return problems.push(`option ${key} appears twice; the second is skipped`);
    if (!label) return problems.push(`option ${key} has no label and is skipped`);
    if (label.length > MAX_OPTION_LABEL_LENGTH) {
      problems.push(`option ${key}'s label is cut to ${MAX_OPTION_LABEL_LENGTH} characters`);
      label = label.slice(0, MAX_OPTION_LABEL_LENGTH);
    }
    seen.add(key);
    rows.push({ id: decisionOptionId(poll.id, key), key, poll: poll.id, organization: String(poll.organization ?? ""), sort: rows.length + 1, label });
  });
  return { rows, problems };
}

async function main(): Promise<void> {
  console.log(`🚀 Poll options to rows${DRY_RUN ? " (dry run)" : ""}`);

  const schemaReady = await exists("/collections/hoa_poll_options");
  const hasKind = await exists("/fields/hoa_polls/kind");
  const hasOpenedAt = await exists("/fields/hoa_polls/opened_at");
  if (!schemaReady || !hasKind || !hasOpenedAt) {
    if (!DRY_RUN) throw new Error("The decisions schema is not applied. Run pnpm create:decisions first.");
    console.log("   ℹ️  The decisions schema is not applied yet: every row and field below is reported as new.");
  }

  const fields = ["id", "title", "status", "organization", "options", "date_created", ...(hasKind ? ["kind"] : []), ...(hasOpenedAt ? ["opened_at"] : [])];
  const polls: PollRow[] = (await directusFetch(`/items/hoa_polls?fields=${fields.join(",")}&limit=-1&sort=date_created`))?.data ?? [];

  const existing = new Set<string>();
  if (schemaReady) {
    const rows = (await directusFetch(`/items/hoa_poll_options?fields=id&limit=-1`))?.data ?? [];
    for (const r of rows) existing.add(String(r.id));
  }
  const votes: { poll: string; option_id: string }[] =
    (await directusFetch(`/items/hoa_poll_votes?fields=poll,option_id&limit=-1`))?.data ?? [];

  let created = 0;
  let kept = 0;
  let kindSet = 0;
  let openedSet = 0;
  let orphanVotes = 0;

  for (const poll of polls) {
    const { rows, problems } = plannedOptions(poll);
    const fresh = rows.filter((r) => !existing.has(r.id));
    const keys = new Set(rows.map((r) => r.key));
    const pollVotes = votes.filter((v) => v.poll === poll.id);
    const orphans = pollVotes.filter((v) => !keys.has(v.option_id));
    orphanVotes += orphans.length;

    const patch: Record<string, string> = {};
    if (!poll.kind) patch.kind = "poll";
    if (!poll.opened_at && (poll.status === "open" || poll.status === "closed") && poll.date_created) patch.opened_at = poll.date_created;

    console.log(`\n🗳️  ${poll.title ?? "(untitled)"} [${poll.id}] ${poll.status ?? "?"}, ${rows.length} options, ${pollVotes.length} votes`);
    for (const p of problems) console.log(`   ⚠️  ${p}`);
    for (const o of orphans) console.log(`   ⚠️  a vote names option ${o.option_id}, which is not on the poll; left as it is`);
    for (const r of rows) {
      const isNew = fresh.includes(r);
      console.log(`   ${isNew ? (DRY_RUN ? "🔎 would create" : "✅ created") : "⏭️  exists"} option ${r.sort} "${r.label}" key ${r.key} → ${r.id}`);
    }
    if (Object.keys(patch).length) {
      console.log(`   ${DRY_RUN ? "🔎 would set" : "✅ set"} ${Object.entries(patch).map(([k, v]) => `${k} = ${v}`).join(", ")}`);
    }

    if (!DRY_RUN) {
      if (fresh.length) await directusFetch("/items/hoa_poll_options", { method: "POST", body: JSON.stringify(fresh) });
      if (Object.keys(patch).length) await directusFetch(`/items/hoa_polls/${poll.id}`, { method: "PATCH", body: JSON.stringify(patch) });
    }
    created += fresh.length;
    kept += rows.length - fresh.length;
    if (patch.kind) kindSet += 1;
    if (patch.opened_at) openedSet += 1;
  }

  const verb = DRY_RUN ? "would be" : "were";
  console.log(`\n📊 ${polls.length} polls: ${created} option rows ${verb} created, ${kept} already existed; kind ${verb} set on ${kindSet}, opened_at on ${openedSet}.`);
  if (orphanVotes) console.log(`   ⚠️  ${orphanVotes} votes name an option their poll does not have.`);
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
