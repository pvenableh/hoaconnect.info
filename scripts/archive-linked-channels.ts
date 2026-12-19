/**
 * Package IN.2 of docs/plan-inbox-and-presence.md (§2.1): a record's thread is its
 * comment thread now, so every channel that carries a `request`, `project` or
 * `vendor` link is archived (status "archived"). The three link columns stay in the
 * schema, unused. Channels with no such link (the board room, direct messages,
 * general channels) are never touched.
 *
 *   pnpm dotenv -- tsx scripts/archive-linked-channels.ts --dry-run   # list what it would archive, write nothing
 *   pnpm dotenv -- tsx scripts/archive-linked-channels.ts             # archive them, one write every 2 s
 *
 * Idempotent: a channel already archived is skipped. One read, then one PATCH per
 * channel (test data, so a handful). Nothing here sends email or messages anyone.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function directus(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  if (res.status >= 300) throw new Error(`${res.status} on ${path.split("?")[0]}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text).data : null;
}

interface Row {
  id: string;
  name?: string | null;
  slug?: string | null;
  status?: string | null;
  request?: string | null;
  project?: string | null;
  vendor?: string | null;
}

/** A channel is linked when it points at a request, a project or a vendor. */
export const isLinked = (c: Row) => !!(c.request || c.project || c.vendor);

async function main() {
  const filter = {
    _and: [
      { status: { _neq: "archived" } },
      { _or: [{ request: { _nnull: true } }, { project: { _nnull: true } }, { vendor: { _nnull: true } }] },
    ],
  };
  const query = new URLSearchParams({
    filter: JSON.stringify(filter),
    fields: "id,name,slug,status,request,project,vendor",
    limit: "500",
  });
  const rows = ((await directus(`/items/hoa_channels?${query}`)) as Row[]).filter(isLinked);
  console.log(`${rows.length} linked channel(s) not yet archived.`);
  for (const c of rows) {
    const link = c.request ? `request ${c.request}` : c.project ? `project ${c.project}` : `vendor ${c.vendor}`;
    console.log(`  ${dryRun ? "would archive" : "archiving"} ${c.slug ?? c.id} "${c.name ?? ""}" (${link})`);
    if (dryRun) continue;
    await directus(`/items/hoa_channels/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: "archived" }) });
    await sleep(2_000);
  }
  console.log(dryRun ? "Dry run: nothing written." : "Done.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
