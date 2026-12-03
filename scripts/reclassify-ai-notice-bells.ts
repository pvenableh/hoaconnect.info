/**
 * Reclassify AI-notice bell rows written with no collection.
 *
 * Before 7ed60ad4 the AI notices cron (/api/ai/notices/check) wrote its bell
 * rows with `collection: null`. The bell then typed them by subject
 * (core/shared/notifications/bell.ts `typeForRow`), so "$250.00 unpaid, 1 day
 * late: Monthly dues" read as a payment notice and an admin's Payments badge
 * sat at 9+. The fixed writer sets `collection: "ai_notice_history"`, which
 * types a row "insight" (no dock badge). This gives the rows written before the
 * fix, or by a deploy still on older code, the same collection.
 *
 * A row is touched only when it has no collection and its subject matches one
 * of the cron's own title templates (core/server/utils/ai-notices.ts). Nothing
 * is deleted, and read state is left as it is.
 *
 * Dry run by default; pass --apply to write.
 *
 *       pnpm run reclassify:ai-notice-bells
 *       pnpm run reclassify:ai-notice-bells -- --apply
 *
 * Prerequisites: DIRECTUS_URL + DIRECTUS_STATIC_TOKEN in .env.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
const APPLY = process.argv.slice(2).includes("--apply");

/** The cron's notice titles (ai-notices.ts), anchored, so a real payment notice never matches. */
export const AI_NOTICE_TITLES: RegExp[] = [
  /^Open \d+ days: /,
  /^\d+ days? past due: /,
  /^Unassigned for \d+ days: /,
  /^\$[\d,]+\.\d{2} outstanding — /,
  /^No movement in \d+ days: /,
  /^\$[\d,]+\.\d{2} over budget: /,
  /^\d+ days without a reply: #/,
  /^Cover lapsed \d+ days? ago: /,
  /^Cover expires in \d+ days?: /,
  /^No minutes \d+ days on: /,
  /^\$[\d,]+\.\d{2} unpaid, \d+ days? late: /,
  /^AI credits exhausted$/,
  /^\d+ AI credits? left$/,
];

interface BellRow {
  id: number;
  subject: string | null;
  status: string | null;
  timestamp: string | null;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`${init.method || "GET"} ${path} → ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function main() {
  const query = new URLSearchParams({
    fields: "id,subject,status,timestamp",
    "filter[collection][_null]": "true",
    sort: "-timestamp",
    limit: "-1",
  });
  const { data } = await api<{ data: BellRow[] }>(`/notifications?${query}`);
  const matches = data.filter((r) => AI_NOTICE_TITLES.some((re) => re.test(String(r.subject || ""))));
  console.log(`${data.length} bell rows have no collection; ${matches.length} are AI notices.`);
  for (const r of matches.slice(0, 20)) console.log(`  #${r.id} ${r.timestamp ?? ""} [${r.status}] ${r.subject}`);
  if (matches.length > 20) console.log(`  …and ${matches.length - 20} more`);

  if (!APPLY) {
    console.log("Dry run. Pass --apply to set collection = ai_notice_history on these rows.");
    return;
  }
  for (let i = 0; i < matches.length; i += 100) {
    const keys = matches.slice(i, i + 100).map((r) => r.id);
    await api(`/notifications`, { method: "PATCH", body: JSON.stringify({ keys, data: { collection: "ai_notice_history" } }) });
  }
  console.log(`✓ Reclassified ${matches.length} rows.`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
