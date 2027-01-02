/**
 * The reminder tick (Earnest parity round 3, Phase 5a) — what
 * GET/POST /api/reminders/run does each hour:
 *
 *   for each community with a rule on (or every one, on a dry run):
 *     1. load what the rules read — only for the rules that are on;
 *     2. evaluate them for `asOf` on the community's clock (rules.ts);
 *     3. drop keys already in hoa_reminder_log (a read; cheap, not the guard);
 *     4. per group (one member's dues; one meeting's invitees): INSERT the log
 *        rows first — the claim. `reminder_key` is UNIQUE, so of two
 *        overlapping ticks exactly one insert lands; the other gets
 *        RECORD_NOT_UNIQUE and sends nothing for those keys;
 *     5. send what was claimed as ONE notification through notifyUsers()
 *        (bell + push + the branded email twin; dues and violations essential);
 *     6. write each row's `result` (sent | failed) and, for dues, stamp the
 *        charges the way the billing worker does (`metadata.reminders`).
 *
 * At most once: a run that dies between 4 and 5 leaves `claimed` rows and the
 * reminder is missed, never doubled (Earnest's `invoice_reminders` trade — a
 * missed reminder is fixed by the next stage or a person; a doubled one is
 * already in someone's inbox). A 40 s budget is checked before each community
 * and each group; what is left is still due on the next tick, because every
 * stage is a window (rules.ts).
 *
 * `dry: true` evaluates and reads the log, and writes nothing: no claim, no
 * send, no stamp. It lists what would go out, and what rules that are off
 * would send.
 */
import { paymentOptionsOn } from "./payment-options";
import { contractAlertsReady, readContracts } from "./contract-alerts";
import { projectDatesReady, readProjectSteps } from "./project-dates";
import { VENDOR_END_FIELDS, vendorEndsOn } from "#core/shared/vendors/contract-end";
import * as sdk from "@directus/sdk";
import { fromAbsolute, toCalendarDate } from "@internationalized/date";
import { residencyFor } from "#core/shared/members/residency";
import { isCurrentVoterLink } from "#core/shared/decisions/access";
import { kindOf } from "#core/shared/decisions/records";
import { decisionResult, optionsOf } from "#core/shared/decisions/view";
import { DECISION_FIELDS } from "./decision-reads";
import { orgTimeZone } from "#core/shared/org-timezone";
import { readMemberTimeZones } from "./member-time-zones";
import {
  anyReminderEnabled,
  REMINDER_RULES,
  resolveReminderSettings,
  type ReminderRule,
  type ResolvedReminderSettings,
} from "#core/shared/reminders/settings";
import {
  evaluateReminders,
  EVENT_WINDOW_MS,
  groupReminders,
  instant,
  OVERDUE_SPAN_DAYS,
  WORKER_STAGE,
  type ChargeInput,
  type MeetingInput,
  type PollInput,
  type Reminder,
  type ReminderSnapshot,
  type RequestInput,
  type VendorInput,
  type AckNoticeInput,
  type FormInput,
} from "#core/shared/reminders/rules";
import { formsGate } from "#core/shared/billing/forms-plan";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { heldHomes, isHeldCharge } from "#core/shared/money/paid-ahead";
import { composeReminder, reminderPushActions, type ComposedReminder } from "#core/shared/reminders/messages";
import { isNotUnique } from "./email-send-queue";

export const REMINDER_BUDGET_MS = 40_000;

// ── The store ───────────────────────────────────────────────────────────────

export interface ReminderOrg {
  id: string;
  slug: string;
  name: string;
  timeZone: string;
  graceDays: number;
  /** `settings.reminders`, raw. */
  reminders: unknown;
}

export interface ReminderLogRow {
  organization: string;
  rule: ReminderRule;
  stage: string;
  reminder_key: string;
  /** Null for a member with no account, who is emailed at their address. */
  recipient: string | null;
  entity_collection: string;
  entity_id: string;
  channels: string;
  result: "claimed";
}

/** One poll or request: an event reads just it, not the community's whole queue. */
export interface ReminderEntityRef {
  collection: "hoa_polls" | "hoa_requests";
  id: string;
}

export interface ReminderStore {
  /** Every community, or the one whose slug or id is `org`. */
  listOrgs(org?: string | null): Promise<ReminderOrg[]>;
  /** What the rules read, for `rules` only. */
  loadSnapshot(
    org: ReminderOrg,
    settings: ResolvedReminderSettings,
    opts: { asOf: Date; rules: ReminderRule[]; only?: ReminderEntityRef }
  ): Promise<ReminderSnapshot>;
  /** Which of these keys are already logged. */
  existingKeys(keys: string[]): Promise<Set<string>>;
  /** One transaction: every row or none. Throws RECORD_NOT_UNIQUE when a key is taken. Returns the ids. */
  insertLogs(rows: ReminderLogRow[]): Promise<string[]>;
  /** One row. Throws RECORD_NOT_UNIQUE when the key is taken. */
  insertLog(row: ReminderLogRow): Promise<string>;
  settleLogs(ids: string[], patch: { result: "sent" | "failed"; detail: string; sent_at: string }): Promise<void>;
  /** Dues: mark the charges as reminded, in the billing worker's vocabulary. */
  stampCharges(chargeIds: string[], workerStage: string, at: string): Promise<void>;
}

export type ReminderSender = (org: ReminderOrg, reminder: ComposedReminder) => Promise<{ bell: number; push: number; email: number }>;

// ── The tick ────────────────────────────────────────────────────────────────

/** Household → its pay link, for those that get one. One read and one write (spec-pay-link §8.1). */
export type ReminderPayLinks = (orgId: string, memberIds: string[]) => Promise<Map<string, string>>;

export interface ReminderTickOptions {
  store: ReminderStore;
  send: ReminderSender;
  /** Omit for no pay links: the emails keep `/payments`. */
  payLinks?: ReminderPayLinks;
  asOf?: Date;
  dry?: boolean;
  /** One community (slug or id). */
  org?: string | null;
  budgetMs?: number;
  /** The clock the budget is measured on (tests). */
  now?: () => number;
}

export interface DryRunItem {
  key: string;
  rule: ReminderRule;
  stage: string;
  member: string;
  audience: string;
  channels: string;
}

export interface ReminderOrgResult {
  id: string;
  slug: string;
  timeZone: string;
  /** "2026-11-03 09:00" on the community's clock. */
  localTime: string;
  /** Reminders due now with their rule on, not yet logged. */
  due: number;
  /** Due but already in the log (sent by an earlier tick). */
  logged: number;
  claimed: number;
  /** Lost the claim to another run (RECORD_NOT_UNIQUE). */
  lost: number;
  sent: number;
  failed: number;
  groups: number;
  /** Dry run: what would go out, and per `rule.stage` what rules that are off would send. */
  wouldSend?: DryRunItem[];
  wouldSendGroups?: Array<{ group: string; subject: string; recipients: number }>;
  off?: Record<string, number>;
  /** Dry run: per `rule.stage`, due but nobody to send it to (no app account). */
  unreachable?: Record<string, number>;
  error?: string;
}

export interface ReminderTickResult {
  asOf: string;
  dry: boolean;
  /** The budget ran out; the next tick carries on. */
  continued: boolean;
  orgs: ReminderOrgResult[];
  totals: { due: number; sent: number; failed: number; lost: number; groups: number };
}

const localTime = (asOf: Date, timeZone: string) => {
  const z = fromAbsolute(asOf.getTime(), timeZone);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${z.year}-${p(z.month)}-${p(z.day)} ${p(z.hour)}:${p(z.minute)}`;
};

const logRow = (orgId: string, r: Reminder): ReminderLogRow => ({
  organization: orgId,
  rule: r.rule,
  stage: r.stage,
  reminder_key: r.key,
  recipient: r.member,
  entity_collection: r.entity.collection,
  entity_id: r.entity.id,
  channels: r.channels.join(","),
  result: "claimed",
});

/**
 * Claim a group: one batch insert, and on a collision (another run holds some
 * of these keys) one insert per row, so the keys still free are claimed and
 * the taken ones are lost.
 */
export async function claimGroup(
  store: ReminderStore,
  orgId: string,
  group: Reminder[]
): Promise<{ claimed: Array<{ reminder: Reminder; id: string }>; lost: number }> {
  const rows = group.map((r) => logRow(orgId, r));
  try {
    const ids = await store.insertLogs(rows);
    return { claimed: group.map((reminder, i) => ({ reminder, id: ids[i]! })), lost: 0 };
  } catch (e) {
    if (!isNotUnique(e)) throw e;
  }
  const claimed: Array<{ reminder: Reminder; id: string }> = [];
  let lost = 0;
  for (let i = 0; i < group.length; i++) {
    try {
      claimed.push({ reminder: group[i]!, id: await store.insertLog(rows[i]!) });
    } catch (e) {
      if (!isNotUnique(e)) throw e;
      lost++;
    }
  }
  return { claimed, lost };
}

export async function runReminderTick(opts: ReminderTickOptions): Promise<ReminderTickResult> {
  const now = opts.now ?? Date.now;
  const started = now();
  const budget = opts.budgetMs ?? REMINDER_BUDGET_MS;
  const overBudget = () => now() - started > budget;
  const asOf = opts.asOf ?? new Date();
  const dry = opts.dry === true;
  const { store } = opts;

  const result: ReminderTickResult = {
    asOf: asOf.toISOString(),
    dry,
    continued: false,
    orgs: [],
    totals: { due: 0, sent: 0, failed: 0, lost: 0, groups: 0 },
  };

  const orgs = await store.listOrgs(opts.org ?? null);
  for (const org of orgs) {
    if (overBudget()) {
      result.continued = true;
      break;
    }
    const settings = resolveReminderSettings(org.reminders);
    if (!dry && !anyReminderEnabled(settings)) continue;

    const out: ReminderOrgResult = {
      id: org.id,
      slug: org.slug,
      timeZone: org.timeZone,
      localTime: localTime(asOf, org.timeZone),
      due: 0,
      logged: 0,
      claimed: 0,
      lost: 0,
      sent: 0,
      failed: 0,
      groups: 0,
    };
    result.orgs.push(out);

    try {
      // A dry run reads every rule, so it can say what the ones that are off would send.
      const rules = dry ? [...REMINDER_RULES] : REMINDER_RULES.filter((r) => settings.rules[r].enabled);
      const snapshot = await store.loadSnapshot(org, settings, { asOf, rules });
      const unreachable: Record<string, number> = {};
      const all = evaluateReminders(snapshot, asOf, (u) => {
        unreachable[`${u.rule}.${u.stage}`] = (unreachable[`${u.rule}.${u.stage}`] ?? 0) + 1;
      });
      const on = all.filter((r) => r.enabled);
      const logged = on.length ? await store.existingKeys(on.map((r) => r.key)) : new Set<string>();
      const fresh = on.filter((r) => !logged.has(r.key));
      out.logged = on.length - fresh.length;
      out.due = fresh.length;
      result.totals.due += fresh.length;

      if (dry) {
        out.wouldSend = fresh.map((r) => ({
          key: r.key,
          rule: r.rule,
          stage: r.stage,
          member: r.member,
          audience: r.audience,
          channels: r.channels.join(","),
        }));
        out.wouldSendGroups = groupReminders(fresh).map((g) => {
          const c = composeReminder(g, settings.rules[g[0]!.rule].copy);
          return { group: c.group, subject: c.subject, recipients: c.recipients.length };
        });
        out.off = {};
        for (const r of all) if (!r.enabled) out.off[`${r.rule}.${r.stage}`] = (out.off[`${r.rule}.${r.stage}`] ?? 0) + 1;
        out.unreachable = unreachable;
        out.groups = out.wouldSendGroups.length;
        continue;
      }

      const groups = groupReminders(fresh);
      const households = groups.flatMap((g) => composeReminder(g).payMemberId ?? []);
      const payUrls = households.length && opts.payLinks ? await opts.payLinks(org.id, households) : null;

      for (const group of groups) {
        if (overBudget()) {
          result.continued = true;
          break;
        }
        const { claimed, lost } = await claimGroup(store, org.id, group);
        out.lost += lost;
        out.claimed += claimed.length;
        if (!claimed.length) continue;

        const composed = composeReminder(
          claimed.map((c) => c.reminder),
          settings.rules[group[0]!.rule].copy
        );
        const payUrl = composed.payMemberId ? payUrls?.get(composed.payMemberId) : undefined;
        if (payUrl) composed.payUrl = payUrl;
        const ids = claimed.map((c) => c.id);
        out.groups++;
        try {
          const counts = await opts.send(org, composed);
          const at = new Date().toISOString();
          await store
            .settleLogs(ids, { result: "sent", detail: `bell ${counts.bell} · push ${counts.push} · email ${counts.email}`, sent_at: at })
            .catch((e) => console.warn("[reminders] settle failed", (e as Error).message));
          out.sent += ids.length;
          if (composed.rule === "dues") {
            const stage = WORKER_STAGE[composed.stage as keyof typeof WORKER_STAGE];
            if (stage) {
              await store
                .stampCharges(composed.entities.map((e) => e.id), stage, at)
                .catch((e) => console.warn("[reminders] charge stamp failed", (e as Error).message));
            }
          }
        } catch (e) {
          out.failed += ids.length;
          await store
            .settleLogs(ids, { result: "failed", detail: String((e as Error)?.message || e).slice(0, 500), sent_at: new Date().toISOString() })
            .catch(() => {});
        }
      }
      if (result.continued) break;
    } catch (e) {
      out.error = String((e as Error)?.message || e).slice(0, 300);
      console.warn(`[reminders] ${org.slug}: ${out.error}`);
    } finally {
      result.totals.sent += out.sent;
      result.totals.failed += out.failed;
      result.totals.lost += out.lost;
      result.totals.groups += out.groups;
    }
  }
  return result;
}

// ── Events ──────────────────────────────────────────────────────────────────

export interface ReminderEventOptions {
  store: ReminderStore;
  send: ReminderSender;
  /** Has `pnpm create:reminder-log` run? Without the log there is no key to claim — and no tick to double up with. */
  provisioned: boolean;
  org: ReminderOrg;
  /** The poll or request it happened to. */
  entity: ReminderEntityRef;
  /** `status` (a request changed), `opened` / `closed` (a poll did). */
  stage: "status" | "opened" | "closed";
  /** The moment it happened (default now). */
  asOf?: Date;
}

export interface ReminderEventResult {
  /** People a notification went to. */
  recipients: number;
  /** Log rows claimed and sent. */
  sent: number;
  /** Keys already in the log: another path sent it. */
  skipped: number;
  lost: number;
  failed: number;
}

/**
 * The engine, for one thing that just happened — a request changed status, a
 * poll opened or closed — sent now instead of at the next tick, and **through
 * the same keys**, so whichever path gets there first is the only one that
 * sends (Session 9, deviation 9). The rule is evaluated exactly as the tick
 * would (same audience, same words, same key), minus the quiet hours.
 *
 * The board's approval still decides the email: with the rule and stage on, the
 * event sends what the tick would (bell, push and the approved email); with
 * them off it is a plain bell and push — the same weight as "new document
 * available" — and the key is claimed either way, so turning the rule on
 * later doesn't announce it a second time.
 */
export async function announceReminderEvent(opts: ReminderEventOptions): Promise<ReminderEventResult> {
  const { store, org, entity, stage } = opts;
  const rule: ReminderRule = entity.collection === "hoa_polls" ? "poll" : "request";
  let asOf = opts.asOf ?? new Date();
  const settings = resolveReminderSettings(org.reminders);
  const result: ReminderEventResult = { recipients: 0, sent: 0, skipped: 0, lost: 0, failed: 0 };

  const snapshot = await store.loadSnapshot(org, settings, { asOf, rules: [rule], only: entity });
  if (stage === "status") {
    // `status_changed_at` is the browser's clock; a browser a few seconds ahead of the
    // server would put the change in the future and the rule would find nothing due.
    const changed = instant(snapshot.requests.find((r) => r.id === entity.id)?.statusChangedAt);
    if (Number.isFinite(changed) && changed > asOf.getTime()) asOf = new Date(changed);
  }
  if (stage === "opened") {
    // A draft put to the community now is "just opened" whatever its `date_created`: the
    // engine anchors "opened" on creation, so an old draft would otherwise be outside the
    // window. A poll created inside the window keeps its own anchor — the tick computes
    // the same key, which is what makes one path send.
    snapshot.polls = snapshot.polls.map((p) =>
      p.id === entity.id && !(instant(p.createdAt) > asOf.getTime() - EVENT_WINDOW_MS) ? { ...p, createdAt: asOf.toISOString() } : p
    );
  }
  const due = evaluateReminders(snapshot, asOf, undefined, { allHours: true }).filter(
    (r) => r.rule === rule && r.stage === stage && r.entity.id === entity.id
  );
  const logged = opts.provisioned && due.length ? await store.existingKeys(due.map((r) => r.key)) : new Set<string>();
  const fresh = due.filter((r) => !logged.has(r.key));
  result.skipped = due.length - fresh.length;

  for (const group of groupReminders(fresh)) {
    const claim = opts.provisioned
      ? await claimGroup(store, org.id, group)
      : { claimed: group.map((reminder) => ({ reminder, id: "" })), lost: 0 };
    result.lost += claim.lost;
    if (!claim.claimed.length) continue;

    const on = claim.claimed[0]!.reminder.enabled;
    const composed = composeReminder(claim.claimed.map((c) => c.reminder), on ? settings.rules[rule].copy : null);
    const ids = claim.claimed.map((c) => c.id).filter(Boolean);
    try {
      const counts = await opts.send(org, { ...composed, channels: on ? composed.channels : composed.channels.filter((c) => c !== "email") });
      result.sent += claim.claimed.length;
      result.recipients += composed.recipients.length;
      if (ids.length) {
        await store
          .settleLogs(ids, { result: "sent", detail: `event · bell ${counts.bell} · push ${counts.push} · email ${counts.email}`, sent_at: new Date().toISOString() })
          .catch((e) => console.warn("[reminders] settle failed", (e as Error).message));
      }
    } catch (e) {
      result.failed += claim.claimed.length;
      if (ids.length) {
        await store
          .settleLogs(ids, { result: "failed", detail: String((e as Error)?.message || e).slice(0, 500), sent_at: new Date().toISOString() })
          .catch(() => {});
      }
    }
  }
  return result;
}

// ── Sending ─────────────────────────────────────────────────────────────────

/** One composed reminder through the notify layer: bell, push, and the email twin. */
export const sendReminder: ReminderSender = async (org, c) => {
  const [{ notifyUsers }, { reminderEmail }, { shouldBlockDemoEmail }] = await Promise.all([import("./notify"), import("./reminder-email"), import("./demo")]);
  // A demo community gets the bell and the push, never the email: the send
  // guard would only simulate it, and the log would count it as sent.
  const wanted = c.channels.includes("email") && !(await shouldBlockDemoEmail(org.id));
  // Where to send money, in a dues reminder (spec-payment-options §8). A failed read leaves the block out.
  const ways =
    wanted && c.rule === "dues" && paymentOptionsOn()
      ? await (await import("./ways-to-pay"))
          .waysForCharges(org.id, c.entities.filter((e) => e.collection === "payment_requests").map((e) => String(e.id)), { appUrl: (useRuntimeConfig().public.appUrl as string) || "" })
          .catch(() => null)
      : null;
  const email = wanted ? reminderEmail(c, ways) : null;
  // The email pays without signing in; the bell and push keep `/payments` (spec-pay-link §8.1, D-113).
  if (email && c.payUrl && !(ways && !ways.empty && !ways.online)) email.cta = { ...email.cta, href: c.payUrl };
  const entity = c.entities[0];
  return notifyUsers({
    organizationId: org.id,
    recipientUserIds: c.recipients,
    category: c.category,
    subject: c.subject,
    message: c.message,
    collection: entity?.collection ?? null,
    item: entity?.id ?? null,
    path: c.path,
    origin: (useRuntimeConfig().public.appUrl as string) || null,
    pushActions: reminderPushActions(c),
    bell: c.channels.includes("bell"),
    push: c.channels.includes("push")
      ? { urgency: c.urgency, ...(c.ttlSeconds ? { ttlSeconds: c.ttlSeconds } : {}) }
      : false,
    essential: c.essential,
    email: email
      ? {
          subject: c.subject,
          heading: email.heading,
          bodyHtml: email.bodyHtml,
          cta: email.cta,
          emailType: email.emailType,
          badgeLabel: email.badgeLabel,
          contentPartial: email.contentPartial,
          track: true,
        }
      : null,
  });
};

// ── The Directus store ──────────────────────────────────────────────────────

type DirectusLike = { request: (op: any) => Promise<any> };

// Untyped and looked up at call time, as email-send-queue.ts does, so a test
// that mocks @directus/sdk without some builder still imports this module.
const op = (name: string) => (...args: unknown[]) => (sdk as any)[name](...args);
const readItems = op("readItems");
const createItem = op("createItem");
const createItems = op("createItems");
const updateItems = op("updateItems");
const updateItem = op("updateItem");
const readFieldsByCollection = op("readFieldsByCollection");

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "string" || typeof v === "number" ? String(v) : idOf((v as { id?: unknown }).id);

const LOG = "hoa_reminder_log";
const OPEN_REQUEST = ["open", "in_progress", "waiting"];
const CHARGE_LABELS: Record<string, string> = {
  monthly_dues: "Monthly dues",
  assessment: "Assessment",
  late_fee: "Late fee",
  other: "Charge",
};
const HOUR_MS = 3_600_000;

const isoDay = (asOf: Date, timeZone: string, addDays: number) =>
  toCalendarDate(fromAbsolute(asOf.getTime(), timeZone)).add({ days: addDays }).toString();

/** "Repaint the fence — 12 of 20 votes"; a tie names both; no votes says so. */
export function pollResultSentence(options: unknown, votes: Array<{ option_id?: unknown }>): string {
  const list = Array.isArray(options) ? options : [];
  if (!votes.length) return "No votes were cast";
  const counts = new Map<string, number>();
  for (const v of votes) {
    const k = String(v.option_id ?? "");
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const tallied = list.map((o: any, i: number) => ({
    label: String(o?.label ?? o?.id ?? i),
    count: counts.get(String(o?.id ?? i)) ?? 0,
  }));
  const top = Math.max(0, ...tallied.map((t) => t.count));
  const leaders = tallied.filter((t) => t.count === top && top > 0);
  const total = votes.length;
  if (!leaders.length) return "No votes were cast";
  if (leaders.length > 1) return `A tie between ${leaders.map((l) => l.label).join(" and ")} — ${top} of ${total} votes each`;
  return `${leaders[0]!.label} — ${top} of ${total} votes`;
}

/** An open charge as the dues rules read it, with its household. */
export type DuesCharge = ChargeInput & { memberId: string | null; unitId: string | null };

export interface LoadedDues {
  /** Open charges with something remaining that match the filter, pending payments not yet taken out. */
  charges: DuesCharge[];
  /** While QuickBooks leads (docs/spec-quickbooks.md Decided 12) no dues reminder goes out. */
  quickbooksLeads: boolean;
  /** Charge ids with a bank payment on its way (spec-payments-exact §3): no reminder. */
  onTheirWay: Set<string>;
  /** Charge ids whose home's paid-ahead credit has not posted (PB.A): no reminder. */
  held: Set<string>;
}

/**
 * The dues reminders' read, for the tick (a due-date window) and for "Send
 * Reminder Now" (named members or charges): the community's open charges with
 * something remaining that also match `filter`, each with who its reminder
 * may reach (the billed member's user, the unit's current residents, and a
 * representative who manages an owner's billing), plus the two suppressions
 * the caller applies: QuickBooks leading, and payments on their way.
 */
export async function loadDuesCharges(
  directus: DirectusLike,
  org: { id: string },
  asOf: Date,
  filter: Record<string, unknown>
): Promise<LoadedDues> {
  const read = async <T = any>(collection: string, query: Record<string, unknown>): Promise<T[]> =>
    ((await directus.request(readItems(collection, { limit: -1, ...query }))) as T[]) ?? [];
  // QuickBooks invoices and reminds while it leads, and a charge the app made
  // before connecting carries no new notice. Before the schema the collection
  // answers 403, which means no link.
  // With QuickBooks writing on (spec-quickbooks-push.md §6) the reminders follow
  // who owns charges: a `confirming` link does not lead, and setup D (read only
  // while PAYMENT_OPTIONS=1) reminds nothing here. Off: exactly as before.
  const pushOn = process.env.QUICKBOOKS_PUSH === "1";
  const otherSystem =
    pushOn && process.env.PAYMENT_OPTIONS === "1"
      ? read<any>("hoa_organizations", { filter: { id: { _eq: org.id } }, fields: ["id", "payment_setup"], limit: 1 }).then(
          (rows) => rows[0]?.payment_setup === "other_system",
          () => false
        )
      : Promise.resolve(false);
  const leads = read<any>("quickbooks_links", {
    filter: { organization: { _eq: org.id }, mode: { _eq: "quickbooks_leads" }, status: pushOn ? { _nin: ["frozen", "confirming"] } : { _neq: "frozen" } },
    fields: ["id"],
    limit: 1,
  }).then(
    async (links) => links.length > 0 || (await otherSystem),
    (e) => {
      const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
      if (err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403) return false;
      throw e;
    }
  );
  const pending = read<any>("payment_transactions", {
    filter: { organization: { _eq: org.id }, status: { _eq: "pending" } },
    fields: [...PENDING_TX_FIELDS],
  });
  // PB.A: homes whose paid-ahead credit has not posted get no dues notice.
  // Before 4.11's schema the read answers 403, which means none is held.
  const paidAhead = read<any>("opening_adjustments", {
    filter: { organization: { _eq: org.id }, kind: { _eq: "owner" }, status: { _eq: "proposed" } },
    fields: ["id", "kind", "status", "amount", "member", "unit", "approval.lines"],
  }).then(heldHomes, (e) => {
    const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
    if (err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403) return new Set<string>();
    throw e;
  });
  const [rows, quickbooksLeads, pendingTxs, heldKeys] = await Promise.all([
    read<any>("payment_requests", {
      filter: {
        organization: { _eq: org.id },
        status: { _in: ["active", "partially_paid", "overdue"] },
        amount_remaining: { _gt: 0 },
        ...filter,
      },
      fields: ["id", "title", "request_type", "status", "amount_remaining", "due_date", "metadata", "unit", "member.id", "member.user"],
    }),
    leads,
    pending,
    paidAhead,
  ]);
  const onTheirWay = chargesOnTheirWay(pendingTxs);
  const held = new Set(rows.filter((r) => isHeldCharge({ member: r.member, unit: r.unit }, heldKeys)).map((r) => String(r.id)));
  if (quickbooksLeads) return { charges: rows.map((r) => duesCharge(r, new Map(), new Set(), new Map())), quickbooksLeads, onTheirWay, held };
  // Only the units of charges that can be reminded are read.
  const units = [...new Set(rows.filter((r) => !onTheirWay.has(String(r.id))).map((r) => idOf(r.unit)).filter(Boolean) as string[])];
  const residents = new Map<string, ChargeInput["residents"]>();
  // `unit|member` of each current owner, and who manages the unit's billing for them.
  const owns = new Set<string>();
  const managers = new Map<string, ChargeInput["residents"]>();
  if (units.length) {
    const links = await read<any>("hoa_member_units", {
      filter: { unit_id: { _in: units } },
      fields: ["unit_id", "member_type", "can_manage_billing", "is_primary_unit", "end_date", "status", "member_id.id", "member_id.user", "member_id.member_type", "member_id.status"],
    });
    for (const l of links) {
      if (l.status === "archived" || l.member_id?.status !== "active") continue;
      const userId = idOf(l.member_id?.user);
      const unit = idOf(l.unit_id);
      if (!unit) continue;
      // residencyFor on this one link: an ended link resolves to the member's own type.
      if (l.end_date && Date.parse(l.end_date) < asOf.getTime()) continue;
      // Dues are the owner's: a representative is asked for them only with billing on (core/shared/billing/managed.ts).
      if (l.member_type === "representative") {
        if (userId && l.can_manage_billing === true) managers.set(unit, [...(managers.get(unit) ?? []), { userId, residency: "owner" }]);
        continue;
      }
      const residency = residencyFor(
        { member_type: l.member_id?.member_type, units: [{ member_type: l.member_type, is_primary_unit: l.is_primary_unit, end_date: l.end_date }] } as any,
        { asOf }
      );
      if (residency === "owner") owns.add(`${unit}|${idOf(l.member_id)}`);
      if (userId) residents.set(unit, [...(residents.get(unit) ?? []), { userId, residency }]);
    }
  }
  return { charges: rows.map((r) => duesCharge(r, residents, owns, managers)), quickbooksLeads, onTheirWay, held };
}

function duesCharge(
  r: any,
  residents: Map<string, ChargeInput["residents"]>,
  owns: Set<string>,
  managers: Map<string, ChargeInput["residents"]>
): DuesCharge {
  const meta = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
  const sent = meta.reminders && typeof meta.reminders === "object" ? meta.reminders : {};
  const unit = idOf(r.unit);
  return {
    id: String(r.id),
    label: String(r.title || CHARGE_LABELS[r.request_type] || "Charge"),
    status: r.status ?? null,
    amountRemaining: Number(r.amount_remaining) || 0,
    dueDate: r.due_date ?? null,
    billedUserId: idOf(r.member?.user),
    residents: [
      ...(residents.get(unit ?? "") ?? []),
      ...(owns.has(`${unit}|${idOf(r.member)}`) ? (managers.get(unit ?? "") ?? []) : []),
    ],
    sentStages: Object.keys(sent).filter((k) => !!sent[k]),
    memberId: idOf(r.member),
    unitId: unit,
  };
}

/**
 * `provisioned: false` (before `pnpm create:reminder-log`) is for the dry run
 * only: it reads without `timezone` and `settings.reminders` (Directus 403s a
 * field that doesn't exist) and treats the log as empty. It has no log to
 * write to, and the route never sends through it.
 */
export function directusReminderStore(directus: DirectusLike, opts: { provisioned?: boolean; contractsReady?: () => boolean; projectDatesReady?: () => boolean } = {}): ReminderStore {
  const provisioned = opts.provisioned !== false;
  const read = async <T = any>(collection: string, query: Record<string, unknown>): Promise<T[]> =>
    ((await directus.request(readItems(collection, { limit: -1, ...query }))) as T[]) ?? [];

  return {
    async listOrgs(org) {
      const key = (org || "").trim();
      const filter = !key ? {} : /^[0-9a-f-]{36}$/i.test(key) ? { id: { _eq: key } } : { slug: { _eq: key } };
      const rows = await read<any>("hoa_organizations", {
        filter,
        fields: provisioned
          ? ["id", "slug", "name", "timezone", "payment_grace_period_days", { settings: ["reminders"] }]
          : ["id", "slug", "name", "payment_grace_period_days"],
        sort: ["slug"],
      });
      return rows.map((o) => ({
        id: String(o.id),
        slug: String(o.slug ?? ""),
        name: String(o.name ?? o.slug ?? ""),
        timeZone: orgTimeZone(o),
        graceDays: Math.max(0, Math.floor(Number(o.payment_grace_period_days) || 0)),
        reminders: o.settings && typeof o.settings === "object" ? (o.settings as any).reminders ?? null : null,
      }));
    },

    async loadSnapshot(org, settings, { asOf, rules, only }) {
      const want = new Set(rules);
      const tz = org.timeZone;
      const snap: ReminderSnapshot = {
        org: { id: org.id, slug: org.slug, name: org.name, timeZone: tz, graceDays: org.graceDays },
        settings,
        charges: [],
        meetings: [],
        requests: [],
        polls: [],
        vendors: [],
        contracts: [],
        notices: [],
        forms: [],
        adminUserIds: [],
      };
      const { orgAudienceUserIds, adminUserIds } = await import("./notification-events");
      const audiences = new Map<string, Promise<string[]>>();
      const audience = (tag: string | null | undefined) => {
        const t = String(tag || "all").replace(/\s+/g, "_").toLowerCase();
        if (!audiences.has(t)) audiences.set(t, orgAudienceUserIds(org.id, t).catch(() => []));
        return audiences.get(t)!;
      };
      const tasks: Array<Promise<void>> = [];

      if (want.has("dues")) {
        tasks.push(
          (async () => {
            const loaded = await loadDuesCharges(directus, org, asOf, {
              due_date: {
                _gte: isoDay(asOf, tz, -(org.graceDays + OVERDUE_SPAN_DAYS + 1)),
                _lte: isoDay(asOf, tz, settings.rules.dues.days + 1),
              },
            });
            if (loaded.quickbooksLeads) return;
            snap.charges = loaded.charges
              .filter((c) => !loaded.onTheirWay.has(c.id) && !loaded.held.has(c.id))
              .map(({ unitId: _u, ...c }) => c satisfies ChargeInput);
          })()
        );
      }

      if (want.has("meeting")) {
        tasks.push(
          (async () => {
            const rows = await read<any>("hoa_meetings", {
              filter: {
                organization: { _eq: org.id },
                is_published: { _eq: true },
                meeting_date: { _gte: asOf.toISOString(), _lte: new Date(asOf.getTime() + 8 * 24 * HOUR_MS).toISOString() },
              },
              // The attachments' names ride on the same read, for the email's list.
              fields: ["id", "title", "meeting_date", "status", "is_published", "location", "target_audience", "attachments.directus_files_id.filename_download"],
            });
            snap.meetings = await Promise.all(
              rows.map(async (m) => ({
                id: String(m.id),
                title: String(m.title || "Meeting"),
                startsAt: m.meeting_date ?? null,
                status: m.status ?? null,
                published: m.is_published === true,
                location: m.location ?? null,
                audienceUserIds: await audience(m.target_audience),
                attachments: ((m.attachments ?? []) as any[])
                  .map((a) => a?.directus_files_id?.filename_download)
                  .filter((n): n is string => typeof n === "string" && !!n),
              } satisfies MeetingInput))
            );
          })()
        );
      }

      if (want.has("request") || want.has("violation")) {
        tasks.push(
          (async () => {
            const rows = await read<any>("hoa_requests", {
              filter: {
                organization: { _eq: org.id },
                ...(only?.collection === "hoa_requests" ? { id: { _eq: only.id } } : {}),
                _or: [
                  { status: { _in: OPEN_REQUEST } },
                  { status: { _in: ["resolved", "closed"] }, date_updated: { _gte: new Date(asOf.getTime() - 48 * HOUR_MS).toISOString() } },
                ],
              },
              fields: ["id", "type", "title", "status", "metadata", "submitted_by", "assigned_to", "member.user", "date_created", "date_updated"],
            });
            // The last comment on each open request — activity the row's own date doesn't see.
            const lastComment = new Map<string, string>();
            const open = rows.filter((r) => OPEN_REQUEST.includes(r.status)).map((r) => String(r.id));
            if (open.length) {
              const agg = await directus
                .request(
                  readItems("hoa_comments", {
                    filter: { target_collection: { _eq: "hoa_requests" }, target_id: { _in: open } },
                    aggregate: { max: ["date_created"] },
                    groupBy: ["target_id"],
                    limit: -1,
                  })
                )
                .catch(() => []);
              for (const a of (agg as any[]) ?? []) {
                const at = a?.max?.date_created ?? a?.max_date_created;
                if (a?.target_id && at) lastComment.set(String(a.target_id), String(at));
              }
            }
            const latest = (...vals: Array<string | null | undefined>) =>
              vals.filter(Boolean).sort((a, b) => Date.parse(b!) - Date.parse(a!))[0] ?? null;
            snap.requests = rows.map((r) => {
              const meta = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
              return {
                id: String(r.id),
                type: r.type ?? null,
                title: String(r.title || "Request"),
                status: r.status ?? null,
                workflowState: typeof meta.workflow_state === "string" ? meta.workflow_state : null,
                statusChangedAt: typeof meta.status_changed_at === "string" ? meta.status_changed_at : null,
                submittedBy: idOf(r.submitted_by),
                assignedTo: idOf(r.assigned_to),
                memberUserId: idOf(r.member?.user),
                cureBy: typeof meta.cure_by === "string" ? meta.cure_by : null,
                lastActivityAt: latest(r.date_updated, r.date_created, lastComment.get(String(r.id))),
              } satisfies RequestInput;
            });
          })()
        );
      }

      if (want.has("poll")) {
        tasks.push(
          (async () => {
            const since = new Date(asOf.getTime() - 48 * HOUR_MS).toISOString();
            const rows = await read<any>("hoa_polls", {
              filter: {
                organization: { _eq: org.id },
                ...(only?.collection === "hoa_polls" ? { id: { _eq: only.id } } : {}),
                _or: [{ status: { _eq: "open" } }, { status: { _eq: "closed" }, closes_at: { _gte: since } }],
              },
              fields: [...DECISION_FIELDS],
            });
            if (!rows.length) return;
            const ids = rows.map((p) => p.id);
            const ballots = rows.filter((p) => kindOf(p) === "ballot").map((p) => p.id);
            const ofPolls = { poll: { _in: ids }, organization: { _eq: org.id } };
            // Side by side: votes, option rows, and (ballots) the frozen lists and every owner link here.
            const [votes, options, eligible, ownerLinks] = await Promise.all([
              read<any>("hoa_poll_votes", { filter: ofPolls, fields: ["id", "poll", "user", "unit", "cast_by", "option_id"] }),
              read<any>("hoa_poll_options", { filter: ofPolls, fields: ["id", "poll", "key", "sort", "label"] }),
              ballots.length
                ? read<any>("hoa_poll_eligible_units", { filter: { poll: { _in: ballots }, organization: { _eq: org.id } }, fields: ["poll", "unit", "unit_number", "weight"] })
                : Promise.resolve([]),
              ballots.length
                ? read<any>("hoa_member_units", {
                    filter: { member_type: { _in: ["owner", "representative"] }, member_id: { organization: { _eq: org.id }, status: { _eq: "active" } } },
                    fields: ["unit_id", "member_type", "can_vote", "end_date", "status", "member_id.user"],
                  })
                : Promise.resolve([]),
            ]);
            // Who may cast each unit's vote (user ids): its current owners, and a representative with voting on.
            const ownersOf = new Map<string, string[]>();
            for (const l of ownerLinks) {
              if (l.status === "archived" || !isCurrentVoterLink(l, asOf)) continue;
              const unit = idOf(l.unit_id);
              const user = idOf(l.member_id?.user);
              if (unit && user) ownersOf.set(unit, [...new Set([...(ownersOf.get(unit) ?? []), user])]);
            }
            snap.polls = await Promise.all(
              rows.map(async (p) => {
                const id = String(p.id);
                const ofThis = <T extends { poll?: unknown }>(list: T[]) => list.filter((r) => idOf(r.poll) === id);
                const mine = ofThis(votes);
                const base = {
                  id,
                  question: String(p.title || "Poll"),
                  status: p.status ?? null,
                  createdAt: p.opened_at ?? p.date_created ?? null,
                  closesAt: p.closes_at ?? null,
                };
                if (kindOf(p) === "ballot") {
                  const list = ofThis(eligible);
                  const result = decisionResult({ decision: p, options: ofThis(options), votes: mine, eligible: list });
                  const units = list.map((e) => idOf(e.unit)).filter(Boolean) as string[];
                  const onList = new Set(units);
                  return {
                    ...base,
                    audienceUserIds: [],
                    voterUserIds: [],
                    resultSentence: result.outcome.sentence,
                    ballot: {
                      unitOwners: units.map((unitId) => ({ unitId, userIds: ownersOf.get(unitId) ?? [] })),
                      votedUnitIds: [...new Set(mine.map((v) => idOf(v.unit)).filter((u): u is string => !!u && onList.has(u)))],
                    },
                  } satisfies PollInput;
                }
                const choices = optionsOf(ofThis(options)).map((o) => ({ id: o.key, label: o.label }));
                return {
                  ...base,
                  audienceUserIds: await audience(p.target_audience),
                  voterUserIds: [...new Set(mine.map((v) => idOf(v.user)).filter(Boolean) as string[])],
                  resultSentence: pollResultSentence(choices, mine),
                } satisfies PollInput;
              })
            );
          })()
        );
      }

      if (want.has("coverage")) {
        tasks.push(
          (async () => {
            const rows = await read<any>("hoa_vendors", {
              filter: {
                organization: { _eq: org.id },
                status: { _eq: "active" },
                // The contract date when set, else the older active_until (vendorEndsOn).
                _or: [
                  { contract_end: { _gte: isoDay(asOf, tz, -7), _lte: isoDay(asOf, tz, settings.rules.coverage.days + 1) } },
                  { contract_end: { _null: true }, active_until: { _gte: isoDay(asOf, tz, -7), _lte: isoDay(asOf, tz, settings.rules.coverage.days + 1) } },
                ],
              },
              fields: ["id", "name", "company", ...VENDOR_END_FIELDS],
            });
            snap.vendors = rows.map((v) => ({
              id: String(v.id),
              name: String(v.company || v.name || "A vendor"),
              activeUntil: vendorEndsOn(v),
            } satisfies VendorInput));
            snap.adminUserIds = rows.length ? await adminUserIds(org.id).catch(() => []) : [];
          })()
        );
      }

      if (want.has("project") && (opts.projectDatesReady ?? projectDatesReady)()) {
        tasks.push(
          (async () => {
            snap.projectSteps = await readProjectSteps(read, org.id, asOf, isoDay(asOf, tz, settings.rules.project.days + 1));
          })()
        );
      }

      // The coverage and project rules read them too: each stays quiet about a date a contract alert tells.
      if ((want.has("contract") || ((want.has("coverage") || want.has("project")) && settings.rules.contract.enabled)) && (opts.contractsReady ?? contractAlertsReady)()) {
        tasks.push(
          (async () => {
            snap.contracts = await readContracts(read, org.id, asOf);
          })()
        );
      }

      if (want.has("acknowledgment")) {
        tasks.push(
          (async () => {
            const rows = await read<any>("hoa_announcements", {
              filter: {
                organization: { _eq: org.id },
                status: { _eq: "published" },
                requires_acknowledgment: { _eq: true },
                _and: [
                  { _or: [{ expiry_date: { _null: true } }, { expiry_date: { _gte: asOf.toISOString() } }] },
                  { _or: [{ publish_date: { _null: true } }, { publish_date: { _lte: asOf.toISOString() } }] },
                ],
              },
              fields: ["id", "title", "publish_date", "date_created", "ack_due", "target_audience"],
            });
            const acks = rows.length
              ? await read<any>("hoa_acknowledgments", {
                  filter: { announcement: { _in: rows.map((n) => n.id) }, organization: { _eq: org.id } },
                  fields: ["announcement", "member.user"],
                })
              : [];
            snap.notices = await Promise.all(
              rows.map(async (n) => ({
                id: String(n.id),
                title: String(n.title || "A notice"),
                publishedAt: n.publish_date ?? n.date_created ?? null,
                ackDue: n.ack_due ?? null,
                audienceUserIds: await audience(n.target_audience),
                ackedUserIds: acks
                  .filter((a) => idOf(a.announcement) === String(n.id))
                  .map((a) => idOf(a.member?.user))
                  .filter(Boolean) as string[],
              } satisfies AckNoticeInput))
            );
          })()
        );
      }

      if (want.has("form")) {
        tasks.push(
          (async () => {
            // Ungated plans send no form reminders (the rows are off their homes too).
            const gateOrg = (
              await read<any>("hoa_organizations", {
                filter: { id: { _eq: org.id } },
                fields: [
                  "subscription_status", "trial_ends_at", "is_free_account", "grace_ends_at",
                  { subscription_plan: ["slug", "features", "is_contact_only"] },
                  { billing_account: ["subscription_status", "trial_ends_at", "is_free_account", { subscription_plan: ["slug", "features", "is_contact_only"] }] },
                ],
              })
            )[0];
            if (!formsGate(gateOrg).allowed) return;
            const rows = await read<any>("hoa_forms", {
              filter: { organization: { _eq: org.id }, status: { _eq: "open" } },
              fields: ["id", "title", "sent_at", "date_created", "due_date", "audience"],
            });
            const sigs = rows.length
              ? await read<any>("hoa_form_signatures", {
                  filter: { form: { _in: rows.map((f) => f.id) }, organization: { _eq: org.id } },
                  fields: ["form", "member.user"],
                })
              : [];
            snap.forms = await Promise.all(
              rows.map(
                async (f) =>
                  ({
                    id: String(f.id),
                    title: String(f.title || "A form"),
                    sentAt: f.sent_at ?? f.date_created ?? null,
                    dueDate: f.due_date ?? null,
                    // The form audience is owners | tenants | board | all; the helper's tag for the board is board_members.
                    audienceUserIds: await audience(f.audience === "board" ? "board_members" : (f.audience ?? "owners")),
                    signedUserIds: sigs
                      .filter((s) => idOf(s.form) === String(f.id))
                      .map((s) => idOf(s.member?.user))
                      .filter(Boolean) as string[],
                  }) satisfies FormInput
              )
            );
          })()
        );
      }

      await Promise.all(tasks);
      // Times in a meeting or vote email read on each person's own clock.
      const timed = [
        ...snap.meetings.flatMap((m) => m.audienceUserIds),
        ...snap.polls.flatMap((p) => [...p.audienceUserIds, ...(p.ballot?.unitOwners.flatMap((u) => u.userIds) ?? [])]),
      ];
      if (timed.length) snap.memberTimeZones = await readMemberTimeZones(directus, timed, tz);
      return snap;
    },

    async existingKeys(keys) {
      const found = new Set<string>();
      if (!provisioned) return found;
      // In chunks: a 400-key `_in` is a long URL.
      for (let i = 0; i < keys.length; i += 100) {
        const rows = await read<any>(LOG, { filter: { reminder_key: { _in: keys.slice(i, i + 100) } }, fields: ["reminder_key"] });
        for (const r of rows) if (r.reminder_key) found.add(String(r.reminder_key));
      }
      return found;
    },

    async insertLogs(rows) {
      const created = (await directus.request(createItems(LOG, rows, { fields: ["id"] }))) as Array<{ id: string }>;
      return (created ?? []).map((c) => String(c.id));
    },

    async insertLog(row) {
      const created = (await directus.request(createItem(LOG, row, { fields: ["id"] }))) as { id: string };
      return String(created.id);
    },

    async settleLogs(ids, patch) {
      if (ids.length) await directus.request(updateItems(LOG, ids, patch));
    },

    async stampCharges(chargeIds, workerStage, at) {
      const rows = await read<any>("payment_requests", { filter: { id: { _in: chargeIds } }, fields: ["id", "metadata"] });
      for (const r of rows) {
        const meta = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
        const reminders = { ...(meta.reminders ?? {}), [workerStage]: at };
        await directus.request(
          updateItem("payment_requests", r.id, { reminder_sent: true, reminder_sent_at: at, metadata: { ...meta, reminders } })
        );
      }
    },
  };
}

// ── Is the schema there? ────────────────────────────────────────────────────

export const REMINDER_SCHEMA_FIELDS = {
  hoa_reminder_log: ["reminder_key", "stage", "result"],
  hoa_organizations: ["timezone"],
  block_settings: ["reminders"],
} as const;

const NEGATIVE_TTL_MS = 60_000;
let cachedSchema: { value: boolean; at: number } | null = null;

/** Has `pnpm create:reminder-log` run? A yes is cached for good, a no for a minute. */
export async function reminderSchema(directus: DirectusLike): Promise<boolean> {
  const t = Date.now();
  if (cachedSchema && (cachedSchema.value || t - cachedSchema.at < NEGATIVE_TTL_MS)) return cachedSchema.value;
  const names = async (collection: string) => {
    const rows = await directus.request(readFieldsByCollection(collection)).catch(() => []);
    return new Set(Array.isArray(rows) ? rows.map((r: any) => r?.field).filter(Boolean) : []);
  };
  const entries = Object.entries(REMINDER_SCHEMA_FIELDS);
  const sets = await Promise.all(entries.map(([c]) => names(c)));
  const value = entries.every(([, fields], i) => fields.every((f) => sets[i]!.has(f)));
  cachedSchema = { value, at: t };
  return value;
}

/** Tests only. */
export function _resetReminderSchemaCache(): void {
  cachedSchema = null;
}
