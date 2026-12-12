/**
 * Records the demo community's rows that guided search reads, so the recorded
 * question set (tests/fixtures/ai-questions.json) runs in the suite without
 * Directus (docs/plan-ai-access.md P7).
 *
 *   pnpm record:ai-question-set      # writes tests/fixtures/ai-demo-records.json
 *
 * Read-only. The reads mirror core/server/utils/search-reads.ts without the
 * per-question word filters (the scorer judges every row anyway), keyed as that
 * file keys them, plus each persona's own rows. Re-record after the demo seed
 * changes, then check the set still passes before touching a threshold.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Copied, not imported: core/shared resolves `#core/*` aliases that plain tsx does not.
const ANNOUNCEMENT_TYPES = ["announcement", "newsletter", "notice"]; // core/shared/search
const OPEN_CHARGE_STATUSES = ["active", "partially_paid", "overdue"]; // core/shared/money/member-balance
const personaEmail = (key: string) => `demo-${key}@hoaconnect.info`; // core/shared/demo/scenario

const URL_ = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
if (!URL_ || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}
const SLUG = process.argv.find((a) => a.startsWith("--slug="))?.slice(7) ?? "demo";
const OUT = resolve(import.meta.dirname, "../tests/fixtures/ai-demo-records.json");

const qs = (o: Record<string, unknown>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

async function items(collection: string, params: Record<string, unknown>): Promise<any[]> {
  const res = await fetch(`${URL_}/items/${collection}${qs({ limit: -1, ...params, fields: (params.fields as string[]).join(",") })}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok) throw new Error(`${res.status} reading ${collection}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
}

async function main() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const [org] = await items("hoa_organizations", {
    filter: { slug: { _eq: SLUG } },
    fields: [
      "id", "name", "slug", "modules", "feature_locks", "phone", "email", "street_address", "city", "state", "zip", "timezone",
      "payment_instructions", "default_monthly_dues", "late_fee_enabled", "late_fee_amount", "late_fee_kind", "payment_grace_period_days",
    ],
    limit: 1,
  });
  if (!org) throw new Error(`No community with slug ${SLUG}.`);
  const scoped = (...more: Record<string, unknown>[]) => ({ _and: [{ organization: { _eq: org.id } }, ...more] });
  const EMAIL_FIELDS = ["id", "subject", "content", "sent_at", "web_slug", "visibility", "recipient_filter", "date_updated"];
  const LEDGER_FIELDS = ["id", "event_type", "occurred_at", "actor_name", "visibility", "summary", "payload"];

  const read: Record<string, any[]> = { org: [org] };
  read.p_gov_documents = await items("hoa_governing_documents", { filter: scoped(), fields: ["id", "title", "status", "sort", "or_book", "or_page_start", "recorded_on", "date_updated"] });
  read.p_provisions = await items("hoa_governing_provisions", { filter: scoped(), fields: ["id", "document", "sort", "citation", "heading", "text", "or_page_start", "review_state", "date_updated"] });
  read.p_rules = await items("hoa_governance", { filter: scoped({ status: { _eq: "published" } }), fields: ["id", "title", "status", "section_number", "summary", "content", "effective_date", "date_updated", "date_created"] });
  for (const tier of ["owners", "board"]) {
    read[`p_ledger_${tier}`] = await items("org_audit_log", { filter: scoped({ visibility: { _eq: tier } }), fields: LEDGER_FIELDS, sort: "-occurred_at", limit: 200 });
  }
  read.p_documents = await items("hoa_documents", { filter: scoped({ status: { _eq: "published" } }), fields: ["id", "title", "status", "date_published", "date_updated"] });
  const announcements = await items("hoa_emails", {
    filter: scoped({ status: { _eq: "sent" } }, { email_type: { _in: ANNOUNCEMENT_TYPES } }),
    fields: EMAIL_FIELDS,
    sort: "-sent_at",
    limit: 20,
  });
  read.p_emails = announcements;
  read.f_announcements = announcements;
  read.f_meetings = await items("hoa_meetings", {
    filter: scoped({ is_published: { _eq: true } }),
    fields: ["id", "title", "type", "status", "meeting_date", "location", "minutes", "is_published", "target_audience"],
    sort: "-meeting_date",
    limit: 40,
  });
  read.f_terms = await items("hoa_board_members", {
    filter: {
      _and: [
        { hoa_member: { organization: { _eq: org.id } } },
        { status: { _eq: "published" } },
        { _or: [{ term_start: { _lte: today } }, { term_start: { _null: true } }] },
        { _or: [{ term_end: { _gte: today } }, { term_end: { _null: true } }] },
      ],
    },
    fields: ["title", "holder_name", "hoa_member.first_name", "hoa_member.last_name"],
    sort: "sort",
    limit: 30,
  });
  read.f_managers = await items("hoa_members", { filter: scoped({ is_manager: { _eq: true } }, { status: { _eq: "active" } }), fields: ["first_name", "last_name", "manager_title"], limit: 5 });
  read.f_pastDue = await items("payment_requests", {
    filter: scoped({ status: { _in: [...OPEN_CHARGE_STATUSES] } }, { due_date: { _lt: today } }, { amount_remaining: { _gt: 0 } }),
    fields: ["id", "status", "due_date", "amount_remaining", "source", "unit.id", "unit.unit_number", "member.id", "member.first_name", "member.last_name"],
    limit: 2000,
  });
  read.f_openRequests = await items("hoa_requests", { filter: scoped({ status: { _in: ["open", "in_progress", "waiting"] } }), fields: ["id", "title", "status", "type"], sort: "-date_created", limit: 200 });
  read.f_lead = await items("quickbooks_links", { filter: scoped({ mode: { _eq: "quickbooks_leads" } }, { status: { _neq: "frozen" } }), fields: ["id"], limit: 1 }).catch(() => []);

  // Each persona's own rows (the reads keyed by the caller's user id).
  const personas: Record<string, { userId: string; read: Record<string, any[]> }> = {};
  for (const key of ["owner", "board", "manager"]) {
    const [member] = await items("hoa_members", { filter: scoped({ email: { _eq: personaEmail(key) } }), fields: ["user"], limit: 1 });
    if (!member?.user) throw new Error(`No demo ${key} login.`);
    const mine = { member: { user: { _eq: member.user } } };
    personas[key] = {
      userId: member.user,
      read: {
        f_charges: await items("payment_requests", { filter: scoped(mine, { status: { _neq: "draft" } }), fields: ["id", "title", "status", "amount_remaining", "due_date", "source"], limit: 500 }),
        f_allocations: await items("payment_allocations", { filter: scoped(mine), fields: ["member", "payment_request", "amount", "refund_ref"], limit: 2000 }),
        f_requests: await items("hoa_requests", { filter: scoped({ submitted_by: { _eq: member.user } }), fields: ["id", "title", "status", "submitted_by"], sort: "-date_created", limit: 40 }),
        delivered: await items("hoa_email_recipients", { filter: { member: { user: { _eq: member.user }, organization: { _eq: org.id } } }, fields: ["email"] }),
      },
    };
  }

  const body = { recorded: now.toISOString(), slug: SLUG, read, personas };
  writeFileSync(OUT, `${JSON.stringify(body, null, 1)}\n`);
  const count = Object.fromEntries(Object.entries(read).map(([k, v]) => [k, v.length]));
  console.log(`Wrote ${OUT}\n`, count);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
