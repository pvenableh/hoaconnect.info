/**
 * 1033 Lenox migration, phase 11: link the imported SendGrid events to their
 * recipient rows. The app reads an email's activity through
 * `hoa_email_activity.email_recipient`, which the import left empty (it set
 * only `email_record`), so imported emails read "No activity yet".
 *
 * The match is the webhook's (core/server/api/email/activity.post.ts): the
 * event's `email_record` and address, against that email's recipient rows.
 * Only an empty `email_recipient` is written. An event with no `email_record`,
 * or whose address has no row (or more than one) on that email, is left as it
 * is. A second run changes nothing. The linked ids go to
 * logs/1033-migration-phase11.md.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase11-activity-links.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase11-activity-links.ts
 */
import { DRY, HttpError, appendLog, getOrg, printTallies, readTarget, tally, tallyLines, tgt } from "../lib/migrate-1033";

const key = (email: unknown, address: unknown) => `${email}|${String(address ?? "").trim().toLowerCase()}`;

/** Retries while Directus answers "under pressure" (503): it refused the request, so nothing was written. */
async function patchMany(rows: { id: unknown; email_recipient: string }[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await tgt(`/items/hoa_email_activity?fields=id`, { method: "PATCH", body: JSON.stringify(rows) });
      return;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 503 || attempt === 6) throw e;
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}

async function main() {
  const org = await getOrg();
  console.log(`1033 phase 11: activity links${DRY ? " (dry run)" : ""}`);

  const recipients = await readTarget("hoa_email_recipients", { email: { organization: { _eq: org.id } } }, "id,email,recipient_email");
  const byKey = new Map<string, string | null>();
  for (const r of recipients) {
    const k = key(r.email, r.recipient_email);
    byKey.set(k, byKey.has(k) ? null : r.id);
  }
  const events = await readTarget("hoa_email_activity", { organization: { _eq: org.id } }, "id,email,email_record,email_recipient");

  const skipped = { "already linked": 0, "no email_record": 0, "no recipient row": 0, "more than one row": 0 };
  const links: { id: unknown; email_recipient: string }[] = [];
  const emails = new Set<string>();
  for (const e of events) {
    const match = e.email_record ? byKey.get(key(e.email_record, e.email)) : undefined;
    const reason: keyof typeof skipped | null = e.email_recipient
      ? "already linked"
      : !e.email_record
        ? "no email_record"
        : match === undefined
          ? "no recipient row"
          : match === null
            ? "more than one row"
            : null;
    if (reason) {
      skipped[reason]++;
      tally("activity links", "skipped");
      continue;
    }
    links.push({ id: e.id, email_recipient: match as string });
    emails.add(e.email_record);
    tally("activity links", "filled");
  }

  for (let i = 0; !DRY && i < links.length; i += 100) await patchMany(links.slice(i, i + 100));

  const summary = [
    `events ${events.length}, recipient rows ${recipients.length}`,
    `events linked before: ${skipped["already linked"]}; ${DRY ? "would link" : "linked now"}: ${links.length}, across ${emails.size} emails`,
    `skipped: ${Object.entries(skipped).map(([k, v]) => `${k} ${v}`).join(", ")}`,
  ];
  printTallies();
  for (const line of summary) console.log(`   ${line}`);

  const file = appendLog(
    "phase11",
    [
      `\n## ${new Date().toISOString()}${DRY ? " (dry run)" : ""}`,
      "",
      ...tallyLines().map((l) => `    ${l}`),
      "",
      ...summary.map((l) => `- ${l}`),
      "",
      "Linked (activity id → recipient id; each was empty before):",
      "",
      ...(links.length ? links.map((l) => `    ${l.id} ${l.email_recipient}`) : ["    none"]),
      "",
    ].join("\n")
  );
  console.log(`\n   log: ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
