/**
 * Make one community's existing emails private. Until 2026-12-11 nearly every
 * email was stored `public`, the column's default, whoever it was sent to; a
 * private one opens only for the people in its delivery record and for
 * communications staff (core/server/utils/email-web-access.ts).
 *
 *   pnpm tsx scripts/make-emails-private.ts --org 1033-lenox
 *       the dry run, and the default: counts by kind of subject, writes nothing
 *   … --org 1033-lenox --apply --backup <new file.json>
 *       saves each email's current visibility to the file, then writes
 *   … --ids <id,id,…>
 *       only these emails; lists each one, and stops if one isn't the community's
 *   … --restore <file.json> --apply
 *       puts back what the file holds
 *
 * Only `visibility` is written. No email is sent.
 */
import { readFileSync, writeFileSync } from "node:fs";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? undefined : process.argv[i + 1];
  return v && !v.startsWith("--") ? v : undefined;
};
const APPLY = process.argv.includes("--apply");
const ORG = arg("--org");
const BACKUP = arg("--backup");
const RESTORE = arg("--restore");
const IDS = arg("--ids")?.split(",").map((id) => id.trim()).filter(Boolean);

const stop = (why: string): never => {
  console.error(`❌ ${why}`);
  process.exit(1);
};
if (!DIRECTUS_URL || !TOKEN) stop("Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
if (!ORG && !RESTORE) stop("Say which community: --org <slug>");
if (process.argv.includes("--ids") && !IDS?.length) stop("--ids needs at least one email id");
if (APPLY && !RESTORE && !BACKUP) stop("--apply needs --backup <new file.json>");

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } });
  if (!res.ok) throw new Error(`${path.split("?")[0]}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { data?: any }).data;
}
const get = (collection: string, filter: unknown, fields: string) =>
  call(`/items/${collection}?${new URLSearchParams({ filter: JSON.stringify(filter), fields, limit: "-1" })}`) as Promise<any[]>;

/** First match wins, so a notice about money owed counts as one whatever else its subject says. */
const KINDS: Array<[string, RegExp]> = [
  ["Money owed, dues and payments", /outstanding|collections?\b|past due|delinquen|payment|dues|\bfees?\b/i],
  ["Meetings and minutes", /meeting|minutes|open forum/i],
  ["Access, entry and security", /access|swiftlane|\bcode\b|doorbell|parking|camera/i],
  ["Building work and utilities", /power|fpl|water|gas|roof|railing|elevator|windows?|doors?|electrical|40 ?yr?c?\b|40 year|alarm|inspection|paint|floor/i],
  ["Tests", /\btest\b|\bE\d\b|\{\{/i],
];
const kindOf = (subject: string) => KINDS.find(([, re]) => re.test(subject))?.[0] ?? "Community updates and other";

async function write(ids: string[], visibility: string | null) {
  for (let i = 0; i < ids.length; i += 50)
    await call("/items/hoa_emails", { method: "PATCH", body: JSON.stringify({ keys: ids.slice(i, i + 50), data: { visibility } }) });
}

async function restore(file: string) {
  const saved = JSON.parse(readFileSync(file, "utf8")) as { emails: Array<{ id: string; visibility: string | null }> };
  const groups = new Map<string | null, string[]>();
  for (const e of saved.emails) groups.set(e.visibility, [...(groups.get(e.visibility) ?? []), e.id]);
  for (const [visibility, ids] of groups) {
    console.log(`${APPLY ? "Putting back" : "Would put back"} ${visibility ?? "(none)"}: ${ids.length}`);
    if (APPLY) await write(ids, visibility);
  }
}

async function main() {
  if (RESTORE) return restore(RESTORE);
  const orgs = await get("hoa_organizations", { slug: { _eq: ORG } }, "id,name");
  if (orgs.length !== 1) stop(`${orgs.length} communities have the slug ${ORG}`);
  const emails = await get("hoa_emails", { organization: { _eq: orgs[0].id } }, "id,subject,status,visibility,recipient_count");
  const open = emails.filter((e) => e.visibility !== "private");
  const unknown = (IDS ?? []).filter((id) => !emails.some((e) => e.id === id));
  if (unknown.length) stop(`Not an email of ${orgs[0].name}: ${unknown.join(", ")}`);
  const change = IDS ? open.filter((e) => IDS.includes(e.id)) : open;
  const delivered = await get("hoa_email_recipients", { email: { organization: { _eq: orgs[0].id } }, member: { _nnull: true } }, "email");
  const withRecord = new Set(delivered.map((r) => (typeof r.email === "object" ? r.email?.id : r.email)));

  console.log(`${orgs[0].name}: ${emails.length} emails, ${emails.length - open.length} already private, ${change.length} to make private, ${open.length - change.length} left as they are`);
  if (IDS) for (const e of change) console.log(`  ${e.status}, to ${e.recipient_count ?? "?"}: ${e.subject}`);
  const table = [...KINDS.map(([k]) => k), "Community updates and other"].map((kind) => {
    const of = change.filter((e) => kindOf(String(e.subject ?? "")) === kind);
    return { kind, sent: of.filter((e) => e.status === "sent").length, "not sent": of.filter((e) => e.status !== "sent").length, "sent to 1-5 people": of.filter((e) => e.status === "sent" && e.recipient_count > 0 && e.recipient_count <= 5).length };
  });
  console.table(table);
  const staffOnly = change.filter((e) => e.status === "sent" && !withRecord.has(e.id));
  console.log(`Sent with no delivery record, so only communications staff will open them: ${staffOnly.length}`);
  for (const e of staffOnly) console.log(`  ${e.subject}`);

  if (!APPLY) return console.log("Dry run. Nothing was written.");
  // `wx` refuses to write over an earlier backup.
  writeFileSync(BACKUP!, JSON.stringify({ org: ORG, savedAt: new Date().toISOString(), emails: change.map((e) => ({ id: e.id, visibility: e.visibility ?? null })) }, null, 2), { flag: "wx" });
  await write(change.map((e) => e.id), "private");
  console.log(`Made ${change.length} private. Backup: ${BACKUP}`);
}

main().catch((e) => stop(e.message));
