/**
 * 1033 Lenox migration: target cleanup
 * (docs/spec-1033-final-migration.md, M2d).
 *
 * Default (no flag) writes nothing. It lists the two "[TEST …]" sends with every
 * row that points at them, then (list only, never deleted) the other rows of the
 * org that look like they come from neither legacy nor real use.
 *
 * `--delete-test-sends` deletes those two sends and their child rows, children
 * first, after writing every row's JSON to logs/1033-migration-cleanup.md.
 * Run it only with Peter's approval.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/final-cleanup.ts
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/final-cleanup.ts --delete-test-sends
 */
import {
  ORG_ID,
  appendLog,
  clean,
  getOrg,
  memberIndex,
  readSource,
  readTarget,
  tgt,
} from "../lib/migrate-1033";

const DELETE = process.argv.includes("--delete-test-sends");
const TEST_SUBJECT = /^\s*\[TEST\b/i;
const EXPECTED_SENDS = 2;

type Row = Record<string, any>;
interface Child {
  collection: string;
  pk: string;
  rows: Row[];
}

const inOrg = { organization: { _eq: ORG_ID } };

async function primaryKey(collection: string): Promise<string> {
  const fields = (await tgt(`/fields/${collection}`)).data as Row[];
  return fields.find((f) => f.schema?.is_primary_key)?.field ?? "id";
}

/** The test sends, and every row that points at them, in the order to delete them. */
async function plan() {
  const emails = await readTarget("hoa_emails", inOrg);
  const sends = emails.filter((e) => TEST_SUBJECT.test(e.subject ?? ""));
  const ids = sends.map((e) => e.id);
  const children: Child[] = [];
  if (!ids.length) return { emails, sends, children };

  const relations = (await tgt("/relations")).data as Row[];
  const direct = relations.filter((r) => r.related_collection === "hoa_emails");
  const recipientRows: Row[] = [];
  for (const r of direct) {
    const pk = await primaryKey(r.collection);
    const rows = await readTarget(r.collection, { [r.field]: { _in: ids } });
    if (r.collection === "hoa_email_recipients") recipientRows.push(...rows);
    children.push({ collection: r.collection, pk, rows });
  }

  // Rows that point at those children (activity can name a recipient but no email).
  const parents = new Set(direct.map((r) => r.collection));
  for (const r of relations.filter((x) => parents.has(x.related_collection))) {
    if (r.collection !== "hoa_email_activity" || r.related_collection !== "hoa_email_recipients") {
      throw new Error(`Unhandled relation ${r.collection}.${r.field} → ${r.related_collection}. Stopping.`);
    }
    if (!recipientRows.length) continue;
    const rows = await readTarget(r.collection, { [r.field]: { _in: recipientRows.map((x) => x.id) } });
    const child = children.find((c) => c.collection === r.collection)!;
    const seen = new Set(child.rows.map((x) => x[child.pk]));
    child.rows.push(...rows.filter((x) => !seen.has(x[child.pk])));
  }

  // Loose references by id, with no foreign key.
  for (const collection of ["hoa_activity", "hoa_comments", "hoa_reactions"]) {
    const rows = await readTarget(collection, { target_id: { _in: ids } });
    if (rows.length) children.push({ collection, pk: "id", rows });
  }

  // Activity before recipients, so no row is left pointing at nothing.
  const rank = (c: Child) => (c.collection === "hoa_email_recipients" ? 1 : 0);
  children.sort((a, b) => rank(a) - rank(b));
  return { emails, sends, children };
}

const label = (r: Row) =>
  clean(r.subject ?? r.title ?? r.name ?? [r.first_name, r.last_name].filter(Boolean).join(" ")) ?? r.email ?? r.type ?? "";

/** Rows that match no legacy row or carry a test marker. Listed for Peter; nothing here is deleted. */
async function listOthers(emails: Row[]) {
  console.log("\n── Other rows to look at (list only, never deleted) ──");

  const people = await readSource("people", "id,email,first_name,last_name");
  const members = await readTarget("hoa_members", inOrg, "id,email,first_name,last_name,status,date_created");
  const idx = memberIndex(members);
  const matched = new Set(people.map((p) => idx.find(p)?.id).filter(Boolean));
  const strays = members.filter((m) => !matched.has(m.id));
  console.log(`\nhoa_members matching no legacy person: ${strays.length} of ${members.length}`);
  for (const m of strays) console.log(`   ${m.id}  ${label(m)}  <${m.email ?? "-"}>  ${m.status}  ${String(m.date_created).slice(0, 10)}`);

  const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
  const titles = new Set((await readSource("announcements", "title")).map((a) => norm(a.title)));
  const unmatched = emails.filter((e) => !TEST_SUBJECT.test(e.subject ?? "") && !titles.has(norm(e.subject)));
  console.log(`\nhoa_emails (not "[TEST") matching no legacy announcement title: ${unmatched.length}`);
  for (const e of unmatched) console.log(`   ${e.id}  ${e.subject}  ${e.status}`);

  const relations = (await tgt("/relations")).data as Row[];
  const collections = relations
    .filter((r) => r.related_collection === "hoa_organizations" && r.field === "organization")
    .map((r) => r.collection as string)
    .sort();
  const counts: string[] = [];
  const hits: string[] = [];
  const unread: string[] = [];
  for (const collection of collections) {
    let rows: Row[];
    try {
      rows = await readTarget(collection, inOrg);
    } catch {
      unread.push(collection);
      continue;
    }
    if (!rows.length) continue;
    counts.push(`${collection} ${rows.length}`);
    // Mail and its events are covered above; their addresses and agents would only add noise.
    if (collection.startsWith("hoa_email")) continue;
    for (const r of rows) {
      const text = [r.subject, r.title, r.name, r.first_name, r.last_name, r.email, r.description].filter(Boolean).join(" ");
      if (/\btest\b|\[test|oscar|obie|lorem/i.test(text)) hits.push(`${collection}  ${r.id}  ${label(r)}`);
    }
  }
  console.log(`\nRows with a test marker: ${hits.length}`);
  for (const h of hits) console.log(`   ${h}`);
  console.log(`\nRows per org collection:\n   ${counts.join("\n   ")}`);
  if (unread.length) console.log(`\nCould not read: ${unread.join(", ")}`);
}

async function main() {
  await getOrg();
  const { emails, sends, children } = await plan();

  console.log(`── "[TEST" sends: ${sends.length} of ${emails.length} hoa_emails ──`);
  for (const e of sends) {
    console.log(`   ${e.id}  "${e.subject}"  ${e.status}  sent ${e.sent_at}  recipients ${e.total_recipients}`);
  }
  for (const c of children) {
    console.log(`\n${c.collection}: ${c.rows.length}`);
    for (const r of c.rows) {
      const what = [r.email, r.event ?? r.event_type ?? r.status, r.directus_files_id].filter(Boolean).join("  ");
      console.log(`   ${r[c.pk]}  → ${r.email_record ?? r.hoa_emails_id ?? r.email_recipient ?? ""}  ${what}`);
    }
  }

  if (!DELETE) {
    await listOthers(emails);
    console.log("\nDry run: nothing written.");
    return;
  }

  if (!sends.length) return console.log("Nothing to delete.");
  if (sends.length !== EXPECTED_SENDS) {
    throw new Error(`Expected ${EXPECTED_SENDS} test sends, found ${sends.length}. Stopping.`);
  }

  const all: Child[] = [...children, { collection: "hoa_emails", pk: "id", rows: sends }];
  const count = async (collection: string) => {
    // Rows are counted through their email too: app-written activity may carry no organization.
    const through: Record<string, Record<string, unknown>> = {
      hoa_emails_files: { hoa_emails_id: inOrg },
      hoa_email_recipients: { email: inOrg },
      hoa_email_send_leases: { email: inOrg },
      hoa_email_activity: { _or: [inOrg, { email_record: inOrg }] },
    };
    const filter = through[collection] ?? inOrg;
    const res = await tgt(`/items/${collection}?filter=${encodeURIComponent(JSON.stringify(filter))}&aggregate[count]=*`);
    return Number(res.data[0].count);
  };
  const before: Record<string, number> = {};
  for (const c of all) before[c.collection] = await count(c.collection);

  // The rows are saved before the first delete.
  appendLog(
    "cleanup",
    `## Delete test sends, ${new Date().toISOString()}\n\n### Rows to delete\n\n` +
      all.map((c) => `#### ${c.collection} (${c.rows.length})\n\n\`\`\`json\n${JSON.stringify(c.rows, null, 2)}\n\`\`\`\n`).join("\n")
  );

  for (const c of all) {
    const keys = c.rows.map((r) => r[c.pk]);
    for (let i = 0; i < keys.length; i += 100) {
      await tgt(`/items/${c.collection}`, { method: "DELETE", body: JSON.stringify(keys.slice(i, i + 100)) });
    }
  }

  const lines: string[] = [];
  for (const c of all) {
    lines.push(`| ${c.collection} | ${before[c.collection]} | ${c.rows.length} | ${await count(c.collection)} |`);
  }
  const left = (await readTarget("hoa_emails", inOrg, "id,subject")).filter((e) => TEST_SUBJECT.test(e.subject ?? ""));
  const table = `### Counts\n\n| collection | before | deleted | after |\n|---|---|---|---|\n${lines.join("\n")}\n\n"[TEST" rows left in hoa_emails: ${left.length}\n`;
  const file = appendLog("cleanup", table);
  console.log(`\n${table}\nLog: ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
