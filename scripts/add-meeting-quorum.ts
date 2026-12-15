/**
 * Add hoa_meetings.quorum: whether the meeting had a quorum, as the person
 * writing the minutes records it (docs/plan-meeting-papers.md §4, Attendance).
 *
 *   met | not_met | null (not recorded)
 *
 * A recorded fact, never worked out from the attendees: what counts as a quorum
 * is in each community's bylaws. Ballots have their own (quorum_percent).
 *
 * Idempotent. Run with: pnpm add:meeting-quorum   (add --dry-run to report only)
 * Then: pnpm snapshot:layout
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const body = await res.text();
  return body ? JSON.parse(body) : null;
}

async function main(): Promise<void> {
  // The whole list, so a failed read stops here instead of reading as "absent".
  const fields = (await directusFetch("/fields/hoa_meetings")).data as Array<{ field: string }>;
  if (fields.some((f) => f.field === "quorum")) {
    console.log("⏭️  hoa_meetings.quorum already exists, skipping.");
    return;
  }
  if (DRY_RUN) {
    console.log("🔎 would create field hoa_meetings.quorum (string, nullable: met | not_met). Nothing was written.");
    return;
  }
  await directusFetch("/fields/hoa_meetings", {
    method: "POST",
    body: JSON.stringify({
      field: "quorum",
      type: "string",
      schema: { is_nullable: true },
      meta: {
        interface: "select-dropdown",
        width: "half",
        note: "Whether a quorum was present, as recorded in the minutes. Empty: not recorded.",
        options: { allowNone: true, choices: [{ text: "Quorum present", value: "met" }, { text: "No quorum", value: "not_met" }] },
      },
    }),
  });
  console.log("✅ Created hoa_meetings.quorum. Next: pnpm snapshot:layout");
}

main().catch((e) => {
  console.error("❌", e.message);
  process.exit(1);
});
