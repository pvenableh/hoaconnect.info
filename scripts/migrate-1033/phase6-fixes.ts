/**
 * 1033 Lenox migration, phase 6: fixes found by the phase 5 check
 * (docs/plan-1033-legacy-migration.md › Built), approved 2026-12-05.
 *
 *   meeting times  the August import stored Miami wall time as UTC. Converted,
 *                  only while a row still holds exactly that value.
 *   announcements  those sent from the legacy site after the import: the email
 *                  (as `sent`, nothing is sent), its recipients, and every
 *                  activity event since the import.
 *   Ohana          legacy Mickael Ohana and Sandra Hamou share an address and
 *                  were folded into one member. Mickael is created without the
 *                  address; Sandra loses Mickael's phone and member type.
 *   statuses       the members set `inactive` by hand on 2026-11-12 go back to
 *                  `active`.
 *
 * Each step checks the current value first, so a second run changes nothing.
 * Old values are appended to logs/1033-migration-phase6.md.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase6-fixes.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase6-fixes.ts
 */
import { buildUniqueWebSlug } from "../../core/server/utils/email-branding";
import {
  DRY,
  HttpError,
  appendLog,
  clean,
  dryUuid,
  getOrg,
  legacyToUtc,
  loadUnitMap,
  memberStatusCounts,
  normName,
  normTs,
  printTallies,
  readSource,
  readTarget,
  sameLegacyTime,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const IMPORT_DAY = "2026-08-22";
const INACTIVATED_DAY = "2026-11-12";
const notes: string[] = [];

/** Retries while Directus answers "under pressure" (503): it refused the request, so nothing was written. */
async function post(collection: string, body: unknown): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tgt(`/items/${collection}`, { method: "POST", body: JSON.stringify(body) });
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 503 || attempt === 6) throw e;
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}
const patch = (path: string, body: unknown) => tgt(path, { method: "PATCH", body: JSON.stringify(body) });

// ── Meeting times ───────────────────────────────────────────────────────────
async function fixMeetingTimes(org: TargetOrg) {
  const legacy = await readSource("meetings", "id,date,time");
  const rows = await readTarget("hoa_meetings", { organization: { _eq: org.id } }, "id,meeting_date");
  for (const m of legacy) {
    const wall = `${m.date}T${m.time || "00:00:00"}`;
    const match = rows.find((r) => sameLegacyTime(r.meeting_date, wall));
    if (!match || normTs(match.meeting_date) !== normTs(wall)) {
      tally("meeting times", "skipped");
      if (!match) notes.push(`meeting ${wall}: no row holds this time; left alone`);
      continue;
    }
    const utc = legacyToUtc(wall);
    if (!DRY) await patch(`/items/hoa_meetings/${match.id}`, { meeting_date: utc });
    tally("meeting times", "filled");
    notes.push(`meeting ${match.id}: ${match.meeting_date} → ${utc}${m.time ? "" : " (no time at source: midnight, Miami)"}`);
  }
}

// ── Announcements ───────────────────────────────────────────────────────────
async function importAnnouncements(org: TargetOrg) {
  const announcements = await readSource("announcements", "id,title,subtitle,content,greeting,closing,urgent,date_sent,private");
  const emails = await readTarget("hoa_emails", { organization: { _eq: org.id } }, "id,subject,sent_at,web_slug");
  const people = new Map((await readSource("people", "id,first_name,last_name,email")).map((p) => [p.id, p]));
  const members = await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,email");
  const memberByEmail = new Map<string, string>();
  for (const m of members) if (m.email) memberByEmail.set(String(m.email).toLowerCase(), m.id);
  const slugs = new Set<string>(emails.map((e) => e.web_slug).filter(Boolean));

  const emailFor = new Map<number, string>();
  const missing: any[] = [];
  for (const a of announcements) {
    const subject = clean(a.title);
    if (!subject) continue;
    const match = emails.find((e) => e.subject === subject && sameLegacyTime(e.sent_at, a.date_sent));
    if (match) emailFor.set(a.id, match.id);
    else missing.push(a);
  }
  tally("emails", "skipped", emailFor.size);

  for (const a of missing) {
    // Only what was sent after the import: an older gap would be a deliberate one.
    if (!a.date_sent || a.date_sent < IMPORT_DAY) {
      notes.push(`announcement #${a.id} "${clean(a.title)}" (${a.date_sent}) is missing but predates the import; not written`);
      continue;
    }
    const subject = clean(a.title) as string;
    const web_slug = buildUniqueWebSlug(subject, slugs);
    slugs.add(web_slug);
    const data = {
      organization: org.id,
      subject,
      subtitle: clean(a.subtitle),
      content: clean(a.content) ?? "",
      greeting: clean(a.greeting),
      salutation: clean(a.closing),
      urgent: a.urgent === true,
      sent_at: legacyToUtc(a.date_sent),
      status: "sent",
      email_type: "announcement",
      content_mode: "visual",
      visibility: a.private === true ? "private" : "public",
      web_slug,
    };
    const id = DRY ? dryUuid("hoa_emails", a.id) : (await post("hoa_emails", data))?.data?.id;
    emailFor.set(a.id, id);
    tally("emails", "created");
    notes.push(`announcement #${a.id} → email ${id} "${subject}", sent_at ${data.sent_at}`);
  }

  // Recipients of the newly imported announcements (and any an interrupted run left out).
  const added = missing.filter((a) => emailFor.has(a.id)).map((a) => a.id);
  const recent = announcements.filter((a) => a.date_sent >= IMPORT_DAY && emailFor.has(a.id)).map((a) => a.id);
  const wanted = [...new Set([...added, ...recent])];
  const links = wanted.length ? await readSource("announcements_people", "id,announcements_id,people_id", { announcements_id: { _in: wanted } }) : [];
  const have = new Set(
    (await readTarget("hoa_email_recipients", { email: { organization: { _eq: org.id } } }, "email,recipient_email")).map(
      (r) => `${r.email}|${String(r.recipient_email ?? "").toLowerCase()}`
    )
  );
  const recipients: Record<string, unknown>[] = [];
  for (const l of links) {
    const email = emailFor.get(l.announcements_id);
    const person = people.get(l.people_id);
    if (!email || !person) continue;
    const address = clean(person.email)?.toLowerCase() ?? null;
    const key = `${email}|${address ?? ""}`;
    if (have.has(key)) {
      tally("recipients", "skipped");
      continue;
    }
    have.add(key);
    recipients.push({
      email,
      member: address ? (memberByEmail.get(address) ?? null) : null,
      recipient_email: address,
      recipient_name: [clean(person.first_name), clean(person.last_name)].filter(Boolean).join(" ") || null,
      status: "sent",
    });
  }
  for (let i = 0; !DRY && i < recipients.length; i += 200) await post("hoa_email_recipients", recipients.slice(i, i + 200));
  tally("recipients", "created", recipients.length);

  // Events since the import, matched as the August script keys them.
  const events = await readSource("email_activity", "id,event,email,sg_message_id,clicked_url,announcement,date_created", {
    date_created: { _gte: IMPORT_DAY },
  });
  const key = (e: any, ts: unknown) => `${e.sg_message_id?.trim()}|${e.event}|${e.email?.trim()}|${ts}`;
  const seen = new Set(
    (await readTarget("hoa_email_activity", { organization: { _eq: org.id } }, "sg_message_id,event,email,event_timestamp")).map((e) =>
      key(e, Number(e.event_timestamp))
    )
  );
  const activity: Record<string, unknown>[] = [];
  for (const r of events) {
    const ts = Math.floor(new Date(r.date_created).getTime() / 1000);
    if (seen.has(key(r, ts))) {
      tally("activity", "skipped");
      continue;
    }
    seen.add(key(r, ts));
    activity.push({
      organization: org.id,
      event: r.event,
      email: clean(r.email),
      sg_message_id: clean(r.sg_message_id),
      clicked_url: clean(r.clicked_url),
      event_timestamp: ts,
      email_record: r.announcement ? (emailFor.get(r.announcement) ?? null) : null,
      member: r.email ? (memberByEmail.get(String(r.email).toLowerCase()) ?? null) : null,
    });
  }
  for (let i = 0; !DRY && i < activity.length; i += 50) await post("hoa_email_activity", activity.slice(i, i + 50));
  tally("activity", "created", activity.length);
}

// ── Mickael Ohana / Sandra Hamou ────────────────────────────────────────────
async function splitOhana(org: TargetOrg) {
  const people = await readSource("people", "id,first_name,last_name,email,phone,mailing_address,category,status");
  const mickael = people.find((p) => p.id === 59);
  const sandra = people.find((p) => p.id === 62);
  if (normName(mickael?.first_name, mickael?.last_name) !== "mickael ohana" || normName(sandra?.first_name, sandra?.last_name) !== "sandra hamou") {
    throw new Error("Legacy people #59 / #62 are not Mickael Ohana / Sandra Hamou. Stopping.");
  }
  const members = await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,first_name,last_name,email,phone,member_type");
  const named = (name: string) => members.find((m) => normName(m.first_name, m.last_name) === name);
  const target = named("sandra hamou");
  if (!target) throw new Error("No member named Sandra Hamou. Stopping.");

  let id = named("mickael ohana")?.id as string | undefined;
  if (id) tally("members", "skipped");
  else {
    const data = {
      organization: org.id,
      first_name: "Mickael",
      last_name: "Ohana",
      phone: clean(mickael.phone),
      member_type: "owner",
      status: "active",
    };
    id = DRY ? dryUuid("hoa_members", 59) : (await post("hoa_members", data))?.data?.id;
    tally("members", "created");
    notes.push(`member created: Mickael Ohana ${id} (no email: the legacy one is Sandra Hamou's too)`);
  }

  const unitMap = await loadUnitMap(org.id);
  for (const j of await readSource("units_people", "id,units_id,people_id", { people_id: { _eq: 59 } })) {
    const unit = unitMap.get(j.units_id);
    if (!unit) continue;
    const existing = await readTarget("hoa_member_units", { _and: [{ member_id: { _eq: id } }, { unit_id: { _eq: unit } }] }, "id").catch((e) => {
      if (DRY) return [];
      throw e;
    });
    if (existing.length) tally("unit links", "skipped");
    else {
      if (!DRY) await post("hoa_member_units", { member_id: id, unit_id: unit, is_primary_unit: true });
      tally("unit links", "created");
    }
  }

  const undo: Record<string, null> = {};
  if (target.phone && clean(target.phone) === clean(mickael.phone) && !clean(sandra.phone)) undo.phone = null;
  if (target.member_type === "owner" && sandra.category === "Property Manager") undo.member_type = null;
  if (!Object.keys(undo).length) return tally("Sandra Hamou", "skipped");
  if (!DRY) await patch(`/items/hoa_members/${target.id}`, undo);
  tally("Sandra Hamou", "filled");
  notes.push(`Sandra Hamou ${target.id}: cleared phone (was ${target.phone}) and member_type (was ${target.member_type})`);
}

// ── Statuses ────────────────────────────────────────────────────────────────
async function reactivate(org: TargetOrg) {
  const inactive = await readTarget("hoa_members", { organization: { _eq: org.id }, status: { _eq: "inactive" } }, "id,first_name,last_name");
  if (!inactive.length) return;
  const filter = { collection: { _eq: "hoa_members" }, item: { _in: inactive.map((m) => m.id) } };
  const revisions: any[] =
    (await tgt(`/revisions?filter=${encodeURIComponent(JSON.stringify(filter))}&fields=item,delta,activity.timestamp&sort=id&limit=-1`))?.data ?? [];
  const lastChange = new Map<string, string>();
  for (const r of revisions) if (r.delta?.status) lastChange.set(r.item, `${r.delta.status} ${r.activity.timestamp.slice(0, 10)}`);
  const ids = inactive.filter((m) => lastChange.get(m.id) === `inactive ${INACTIVATED_DAY}`).map((m) => m.id);
  if (ids.length && !DRY) await patch(`/items/hoa_members`, { keys: ids, data: { status: "active" } });
  tally("reactivated", "filled", ids.length);
  tally("reactivated", "skipped", inactive.length - ids.length);
  notes.push(`set back to active (were inactive since ${INACTIVATED_DAY}): ${ids.join(", ") || "none"}`);
}

async function main() {
  console.log(`\n🔧 1033 Lenox phase 6 (fixes)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();
  const before = await memberStatusCounts(org.id);

  await fixMeetingTimes(org);
  // Ohana before the statuses and the recipients: both read the member list.
  await splitOhana(org);
  await reactivate(org);
  await importAnnouncements(org);

  const after = await memberStatusCounts(org.id);
  printTallies();
  console.log(`\n   member status ${JSON.stringify(before)} → ${JSON.stringify(after)}\n`);
  for (const n of notes) console.log(`   - ${n.length > 300 ? `${n.slice(0, 300)}…` : n}`);

  if (!DRY) {
    const file = appendLog(
      "phase6",
      [
        `\n## Phase 6 run, ${new Date().toISOString()}`,
        "",
        `Member status ${JSON.stringify(before)} → ${JSON.stringify(after)}`,
        "",
        "```",
        ...tallyLines(),
        "```",
        "",
        ...notes.map((n) => `- ${n}`),
        "",
      ].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 6 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
