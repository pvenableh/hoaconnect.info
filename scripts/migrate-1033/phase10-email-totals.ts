/**
 * 1033 Lenox migration, phase 10: the recipient totals of the imported
 * announcements, which read "0/0" on the Communications page because the
 * import wrote their recipient rows and left the counts on the email empty.
 *
 * Each total is derived from the email's `hoa_email_recipients` rows the way a
 * send derives it (core/server/utils/email-send-queue.ts › completeSend,
 * email-send-enqueue.ts › writeSnapshot): by row `status`, never by SendGrid
 * event. A bounce or drop stays in `hoa_email_activity`; it does not lower
 * `delivered_count`, which is what SendGrid accepted.
 *
 *   total_recipients, recipient_count  rows to mail (every row not suppressed)
 *   total_sent, delivered_count        rows `sent`
 *   total_failed, failed_count         rows `failed`
 *   total_suppressed                   rows `suppressed`
 *   total_unknown                      rows `unknown`
 *
 * Only an email with recipient rows, no send run (`send_run_key`, so never the
 * app's own queued sends) and nothing but empty or zero totals is touched, and
 * only its empty or zero fields are written. A second run changes nothing.
 * Before/after is appended to logs/1033-migration-phase10.md.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase10-email-totals.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase10-email-totals.ts
 */
import { DRY, HttpError, appendLog, getOrg, printTallies, readTarget, tally, tallyLines, tgt } from "../lib/migrate-1033";

const FIELDS = [
  "total_recipients",
  "total_sent",
  "total_failed",
  "total_suppressed",
  "total_unknown",
  "recipient_count",
  "delivered_count",
  "failed_count",
] as const;

type Totals = Record<(typeof FIELDS)[number], number>;

function derive(rows: { status: string | null }[]): Totals {
  const n = (status: string) => rows.filter((r) => r.status === status).length;
  const [sent, failed, suppressed, unknown] = [n("sent"), n("failed"), n("suppressed"), n("unknown")];
  const total = rows.length - suppressed;
  return {
    total_recipients: total,
    total_sent: sent,
    total_failed: failed,
    total_suppressed: suppressed,
    total_unknown: unknown,
    recipient_count: total,
    delivered_count: sent,
    failed_count: failed,
  };
}

/** Retries while Directus answers "under pressure" (503): it refused the request, so nothing was written. */
async function patch(id: string, body: unknown): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await tgt(`/items/hoa_emails/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      return;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 503 || attempt === 6) throw e;
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}

const show = (o: Record<string, unknown>) => FIELDS.map((f) => `${f}=${o[f] ?? "null"}`).join(" ");

async function main() {
  const org = await getOrg();
  console.log(`1033 phase 10: email totals${DRY ? " (dry run)" : ""}`);

  const emails = await readTarget("hoa_emails", { organization: { _eq: org.id } }, ["id", "subject", "status", "send_run_key", ...FIELDS].join(","));
  const rows = await readTarget("hoa_email_recipients", { email: { organization: { _eq: org.id } } }, "id,email,status");
  const rowsOf = new Map<string, { status: string | null }[]>();
  for (const r of rows) rowsOf.set(r.email, [...(rowsOf.get(r.email) ?? []), r]);

  const reading00 = () => emails.filter((e) => rowsOf.has(e.id) && !e.recipient_count).length;
  const before = reading00();
  const notes: string[] = [];
  const skipped = { "no recipient rows": 0, "app send (has a run)": 0, "totals already set": 0, "not a finished send": 0 };

  for (const e of emails) {
    const own = rowsOf.get(e.id);
    const reason: keyof typeof skipped | null = !own
      ? "no recipient rows"
      : e.send_run_key
        ? "app send (has a run)"
        : e.status !== "sent" && e.status !== "failed"
          ? "not a finished send"
          : FIELDS.some((f) => e[f])
            ? "totals already set"
            : null;
    if (reason) {
      skipped[reason]++;
      tally("email totals", "skipped");
      continue;
    }
    const want = derive(own!);
    // Empty always; a zero only when the derived value says otherwise.
    const data = Object.fromEntries(FIELDS.filter((f) => e[f] === null || e[f] !== want[f]).map((f) => [f, want[f]]));
    if (!Object.keys(data).length) {
      tally("email totals", "skipped");
      continue;
    }
    notes.push(`- ${e.id} "${e.subject}"\n  - before: ${show(e)}\n  - after: ${show({ ...e, ...data })}`);
    if (!DRY) await patch(e.id, data);
    tally("email totals", "filled");
  }

  const filled = notes.length;
  const summary = [
    `emails ${emails.length}, recipient rows ${rows.length}`,
    `emails with rows reading 0 recipients: ${before} before, ${before - filled} ${DRY ? "would remain" : "after"}`,
    `skipped: ${Object.entries(skipped).map(([k, v]) => `${k} ${v}`).join(", ")}`,
  ];
  printTallies();
  for (const line of summary) console.log(`   ${line}`);
  for (const note of notes.slice(0, 3)) console.log(note);

  const file = appendLog(
    "phase10",
    [
      `\n## ${new Date().toISOString()}${DRY ? " (dry run)" : ""}`,
      "",
      ...tallyLines().map((l) => `    ${l}`),
      "",
      ...summary.map((l) => `- ${l}`),
      "",
      ...notes,
      "",
    ].join("\n")
  );
  console.log(`\n   log: ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
