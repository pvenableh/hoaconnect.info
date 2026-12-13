/**
 * "Send Reminder Now" (docs/plan-payments-easy.md 4.3): the work behind
 * POST /api/org/payments/remind and POST /api/org/meetings/:id/remind. The
 * rules are core/shared/reminders/remind-now.ts; this reads what they need,
 * then sends through the reminder engine's own path:
 *
 *   1. read the community, its reminder settings and today's log rows;
 *   2. plan (who gets it, who is skipped and why);
 *   3. per group, INSERT the log rows first (the claim, UNIQUE key: a double
 *      tap on the same day sends once), then `sendReminder` (bell, push and the
 *      branded reminder email; a demo community gets no email), then settle
 *      each row sent or failed.
 *
 * Before `pnpm create:reminder-log` there is no log: nothing is deduped or
 * written, and the send still goes out (as `announceReminderEvent` does).
 * Nothing about money is written: the charges are read, never stamped, so the
 * scheduled reminders still go out on their days.
 */
import * as sdk from "@directus/sdk";
import {
  loggedPair,
  MEETING_REFUSAL_WORDS,
  planDuesRemindNow,
  planMeetingRemindNow,
  REMIND_SKIP_WORDS,
  startOfLocalDay,
  type MeetingRemindRefusal,
  type RemindSkipReason,
} from "#core/shared/reminders/remind-now";
import { groupReminders, type MeetingInput, type Reminder } from "#core/shared/reminders/rules";
import { resolveReminderSettings } from "#core/shared/reminders/settings";
import { composeReminder } from "#core/shared/reminders/messages";
import {
  claimGroup,
  directusReminderStore,
  loadDuesCharges,
  type ReminderOrg,
  type ReminderSender,
  type ReminderStore,
  type ReminderPayLinks,
} from "./reminders";
import { readMemberTimeZones } from "./member-time-zones";

type DirectusLike = { request: (op: any) => Promise<any> };
const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);

/** At most this many households or charges in one ask. */
export const REMIND_MAX_IDS = 500;

export interface RemindDeps {
  directus: DirectusLike;
  send: ReminderSender;
  /** Omit for no pay links: the emails keep `/payments`. */
  payLinks?: ReminderPayLinks;
  /** Has `pnpm create:reminder-log` run? */
  provisioned: boolean;
  /** Tests: the store (default: the Directus one). */
  store?: ReminderStore;
  asOf?: Date;
}

async function orgOf(deps: RemindDeps, orgId: string): Promise<{ org: ReminderOrg; store: ReminderStore }> {
  const store = deps.store ?? directusReminderStore(deps.directus, { provisioned: deps.provisioned });
  const org = (await store.listOrgs(orgId))[0];
  if (!org) throw createError({ statusCode: 404, message: "No such community." });
  return { org, store };
}

/** `loggedPair`s of the rule's log rows since the community's day began. */
async function loggedToday(deps: RemindDeps, org: ReminderOrg, rule: "dues" | "meeting", entityIds: string[], asOf: Date): Promise<Set<string>> {
  const out = new Set<string>();
  if (!deps.provisioned || !entityIds.length) return out;
  const since = startOfLocalDay(asOf, org.timeZone).toISOString();
  for (let i = 0; i < entityIds.length; i += 100) {
    const rows = ((await deps.directus.request(
      readItems("hoa_reminder_log", {
        filter: {
          organization: { _eq: org.id },
          rule: { _eq: rule },
          entity_id: { _in: entityIds.slice(i, i + 100) },
          result: { _in: ["claimed", "sent"] },
          date_created: { _gte: since },
        },
        fields: ["entity_id", "recipient"],
        limit: -1,
      })
    )) ?? []) as Array<{ entity_id?: unknown; recipient?: unknown }>;
    for (const r of rows) if (r.entity_id && r.recipient) out.add(loggedPair(String(r.entity_id), String(r.recipient)));
  }
  return out;
}

/** Claim, send and settle one group. Returns who it reached, or why it didn't go. */
async function sendGroup(
  deps: RemindDeps,
  store: ReminderStore,
  org: ReminderOrg,
  group: Reminder[],
  copy: Parameters<typeof composeReminder>[1],
  note?: string,
  payUrls?: Map<string, string> | null
): Promise<{ sent: string[]; lost: number; failed: boolean }> {
  const claim = deps.provisioned
    ? await claimGroup(store, org.id, group)
    : { claimed: group.map((reminder) => ({ reminder, id: "" })), lost: 0 };
  if (!claim.claimed.length) return { sent: [], lost: claim.lost, failed: false };
  const composed = composeReminder(claim.claimed.map((c) => c.reminder), copy);
  if (note) composed.intro = `${composed.intro} ${note}`;
  const payUrl = composed.payMemberId ? payUrls?.get(composed.payMemberId) : undefined;
  if (payUrl) composed.payUrl = payUrl;
  const ids = claim.claimed.map((c) => c.id).filter(Boolean);
  try {
    const counts = await deps.send(org, composed);
    if (ids.length) {
      await store
        .settleLogs(ids, { result: "sent", detail: `now · bell ${counts.bell} · push ${counts.push} · email ${counts.email}`, sent_at: new Date().toISOString() })
        .catch((e) => console.warn("[remind-now] settle failed", (e as Error).message));
    }
    return { sent: composed.recipients, lost: claim.lost, failed: false };
  } catch (e) {
    if (ids.length) {
      await store
        .settleLogs(ids, { result: "failed", detail: String((e as Error)?.message || e).slice(0, 500), sent_at: new Date().toISOString() })
        .catch(() => {});
    }
    return { sent: [], lost: claim.lost, failed: true };
  }
}

// ── Dues ────────────────────────────────────────────────────────────────────

export interface HouseholdOutcome {
  /** The billed member (`hoa_members` id), when the charges name one. */
  memberId: string | null;
  /** The asked charges of this household. */
  chargeIds: string[];
  outcome: "sent" | "skipped" | "failed";
  reason?: RemindSkipReason;
  /** The reason in words. */
  reasonText?: string;
  /** People it went to (or, on a dry run, would go to). */
  recipients: number;
  /** The charges the reminder names, and what they still owe. */
  remindedChargeIds: string[];
  owedCents: number;
}

export interface DuesRemindResult {
  dryRun: boolean;
  /** Households reminded (on a dry run: that would be). */
  sent: number;
  skipped: number;
  failed: number;
  households: HouseholdOutcome[];
}

export async function remindDuesNow(
  deps: RemindDeps,
  /** `note`: words from the person sending, added to the reminder. */
  ask: { orgId: string; memberIds: string[]; chargeIds: string[]; dryRun: boolean; note?: string }
): Promise<DuesRemindResult> {
  const asOf = deps.asOf ?? new Date();
  const { org, store } = await orgOf(deps, ask.orgId);
  const settings = resolveReminderSettings(org.reminders);

  const or: Array<Record<string, unknown>> = [];
  if (ask.chargeIds.length) or.push({ id: { _in: ask.chargeIds } });
  if (ask.memberIds.length) or.push({ member: { _in: ask.memberIds } });
  const loaded = await loadDuesCharges(deps.directus, org, asOf, { _or: or });
  const remindedToday = await loggedToday(deps, org, "dues", loaded.charges.map((c) => c.id), asOf);
  const plans = planDuesRemindNow({
    charges: loaded.charges,
    onTheirWay: loaded.onTheirWay,
    held: loaded.held,
    quickbooksLeads: loaded.quickbooksLeads,
    remindedToday,
    org,
    settings,
    asOf,
  });

  const households: HouseholdOutcome[] = [];
  const skip = (memberId: string | null, chargeIds: string[], reason: RemindSkipReason, recipients = 0): HouseholdOutcome => ({
    memberId,
    chargeIds,
    outcome: "skipped",
    reason,
    reasonText: REMIND_SKIP_WORDS[reason],
    recipients,
    remindedChargeIds: [],
    owedCents: 0,
  });
  const centsById = new Map(loaded.charges.map((c) => [c.id, Math.round(c.amountRemaining * 100)]));
  const owing = (ids: string[]) => ({ remindedChargeIds: ids, owedCents: ids.reduce((s, id) => s + (centsById.get(id) ?? 0), 0) });

  // One read and one write for every household's link, before the first email.
  const owners = ask.dryRun
    ? []
    : plans.flatMap((p) => (p.outcome === "skip" ? [] : groupReminders(p.reminders).flatMap((g) => composeReminder(g).payMemberId ?? [])));
  const payUrls = owners.length && deps.payLinks ? await deps.payLinks(org.id, [...new Set(owners)]) : null;

  for (const plan of plans) {
    if (plan.outcome === "skip") {
      households.push(skip(plan.memberId, plan.chargeIds, plan.reason!));
      continue;
    }
    if (ask.dryRun) {
      households.push({ memberId: plan.memberId, chargeIds: plan.chargeIds, outcome: "sent", recipients: plan.recipients.length, ...owing(plan.remindedChargeIds) });
      continue;
    }
    const reached = new Set<string>();
    let lost = 0;
    let failed = false;
    for (const group of groupReminders(plan.reminders)) {
      const r = await sendGroup(deps, store, org, group, settings.rules.dues.copy, ask.note, payUrls);
      r.sent.forEach((u) => reached.add(u));
      lost += r.lost;
      failed ||= r.failed;
    }
    if (reached.size) households.push({ memberId: plan.memberId, chargeIds: plan.chargeIds, outcome: "sent", recipients: reached.size, ...owing(plan.remindedChargeIds) });
    else if (failed) households.push({ memberId: plan.memberId, chargeIds: plan.chargeIds, outcome: "failed", recipients: 0, ...owing(plan.remindedChargeIds) });
    else households.push(skip(plan.memberId, plan.chargeIds, lost ? "reminded_today" : "no_account"));
  }

  // An asked member or charge with nothing open is a household with nothing owed.
  const seenMembers = new Set(loaded.charges.map((c) => c.memberId).filter(Boolean) as string[]);
  const seenCharges = new Set(loaded.charges.map((c) => c.id));
  for (const m of ask.memberIds) if (!seenMembers.has(m)) households.push(skip(m, [], "nothing_owed"));
  const orphanCharges = ask.chargeIds.filter((id) => !seenCharges.has(id));
  if (orphanCharges.length) households.push(skip(null, orphanCharges, "nothing_owed"));

  return {
    dryRun: ask.dryRun,
    sent: households.filter((h) => h.outcome === "sent").length,
    skipped: households.filter((h) => h.outcome === "skipped").length,
    failed: households.filter((h) => h.outcome === "failed").length,
    households,
  };
}

// ── Meetings ────────────────────────────────────────────────────────────────

export interface MeetingRemindResult {
  dryRun: boolean;
  /** People it went to (on a dry run: would go to). */
  sent: number;
  /** In the audience but already reminded of it today. */
  skipped: number;
  audience: string;
}

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "string" || typeof v === "number" ? String(v) : idOf((v as { id?: unknown }).id);

export async function remindMeetingNow(
  deps: RemindDeps & { audienceUserIds: (orgId: string, audience: string) => Promise<string[]> },
  ask: { orgId: string; meetingId: string; dryRun: boolean }
): Promise<MeetingRemindResult> {
  const asOf = deps.asOf ?? new Date();
  const rows = ((await deps.directus.request(
    readItems("hoa_meetings", {
      filter: { id: { _eq: ask.meetingId } },
      fields: ["id", "organization", "title", "meeting_date", "status", "is_published", "location", "target_audience", "attachments.directus_files_id.filename_download"],
      limit: 1,
    })
  )) ?? []) as any[];
  const m = rows[0];
  if (!m || idOf(m.organization) !== ask.orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  const { org, store } = await orgOf(deps, ask.orgId);
  const settings = resolveReminderSettings(org.reminders);
  const audience = String(m.target_audience || "all");

  const meeting: MeetingInput = {
    id: String(m.id),
    title: String(m.title || "Meeting"),
    startsAt: m.meeting_date ?? null,
    status: m.status ?? null,
    published: m.is_published === true,
    location: m.location ?? null,
    audienceUserIds: await deps.audienceUserIds(ask.orgId, audience),
    attachments: ((m.attachments ?? []) as any[])
      .map((a) => a?.directus_files_id?.filename_download)
      .filter((n): n is string => typeof n === "string" && !!n),
  };
  const remindedToday = await loggedToday(deps, org, "meeting", [meeting.id], asOf);
  // A dry run only counts; the zones matter only to the words sent.
  const memberTimeZones = ask.dryRun ? undefined : await readMemberTimeZones(deps.directus, meeting.audienceUserIds, org.timeZone);
  const plan = planMeetingRemindNow(meeting, { asOf, timeZone: org.timeZone, remindedToday, memberTimeZones });
  if (plan.refused) throw refusal(plan.refused);

  if (ask.dryRun || !plan.reminders.length) {
    return { dryRun: ask.dryRun, sent: ask.dryRun ? plan.recipients.length : 0, skipped: plan.alreadyReminded, audience };
  }
  // One send per wording: a person on their own clock is a group of their zone.
  let sent = 0;
  let lost = 0;
  let failed = false;
  for (const group of groupReminders(plan.reminders)) {
    const r = await sendGroup(deps, store, org, group, settings.rules.meeting.copy);
    sent += r.sent.length;
    lost += r.lost;
    failed ||= !!r.failed;
  }
  if (failed && !sent) throw createError({ statusCode: 502, message: "The reminder didn't send. Try again." });
  return { dryRun: false, sent, skipped: plan.alreadyReminded + lost, audience };
}

function refusal(reason: MeetingRemindRefusal) {
  return createError({ statusCode: 409, message: MEETING_REFUSAL_WORDS[reason], data: { reason } });
}
