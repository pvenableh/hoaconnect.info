/**
 * The phone line's 15-minute sweep (docs/spec-phone-line.md §11.5), run by
 * GET /api/phone/sweep. Each step is separate, each community within a step is
 * separate, and one failure never stops the rest.
 *
 *   1. Release  a number held over 30 days after the add-on went off
 *   2. Heal     the line and the Twilio account agree with the add-on
 *   3. Stale    a purchase Twilio never confirmed is settled
 *   4. Usage    the month's spend is read where it may have moved
 *   5. Voicemail  one nobody was told about is delivered
 *   6. Audio    prompt files no line points to are deleted after a day
 *
 * A release is for good, so it is checked twice and any doubt keeps the number:
 * the first read only picks candidates; `releaseOne` reads the line, the account
 * and the community's add-ons again, and goes on only if the add-on is off, the
 * line is `suspended`, and `suspended_at` is over 30 days ago, all in that second
 * read. A failed read, a missing row or a bad date is a reason to keep it.
 *
 * Nothing here logs a SID, a token or a phone number.
 */
import { updateItem } from "@directus/sdk";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { PHONE_ACCOUNT_FIELDS, ensureUsageTriggers, refreshUsage, type PhoneAccountRow } from "#core/server/utils/phone-account";
import { onPhoneLineOff, onPhoneLineOn } from "#core/server/utils/phone-lifecycle";
import { cleanPromptFiles } from "#core/server/utils/phone-media";
import { deliverVoicemail } from "#core/server/utils/phone-notify";
import { isStalePending, recoverStalePurchase } from "#core/server/utils/phone-state";
import { releaseNumber } from "#core/server/utils/twilio-master";
import { MAX_CALL_SECONDS, NOTIFY_CLAIM_MS } from "#core/shared/phone/limits";
import { PHONE_HOLD_DAYS, phoneAddonsOf } from "#core/shared/phone/addons";

const DAY = 86_400_000;
const MINUTE = 60_000;
/** A voicemail is delivered by the sweep once it is this old with no `notified_at`, and given up on after two days. */
const VOICEMAIL_AFTER = 10 * MINUTE;
const VOICEMAIL_UNTIL = 2 * DAY;
/** Twilio bills a call when it ends, so one that began this long before the last check may not be in those figures. */
const BILLED_WITHIN = MAX_CALL_SECONDS * 1000 + 15 * MINUTE;
/** Each delivery waits out the claim (phone-notify), so one run does a few; the rest wait for the next. */
export const VOICEMAILS_PER_RUN = 20;

export interface PhoneSweep {
  dry: boolean;
  released: number;
  healedOff: number;
  healedOn: number;
  /** Pending purchases past five minutes. In a dry run, only counted. */
  stale: number;
  recoveredActive: number;
  recoveredReleased: number;
  recoveredDeleted: number;
  usageRefreshed: number;
  voicemails: number;
  /** Prompt audio files deleted (or, in a dry run, that would be). */
  promptFiles: number;
  failed: number;
}

const why = (e: any) => `${e?.name ?? "error"} ${e?.status ?? e?.statusCode ?? e?.code ?? ""}`.trim();
const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") : v ? String(v) : "");

/** A Directus timestamp as a number; one with no zone is read as UTC. NaN when it is not a date. */
function instant(v: unknown): number {
  if (typeof v !== "string" || !v) return NaN;
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(v) ? v : `${v}Z`);
}

/** The hold is over: `suspended_at` is a real date more than 30 days before `now`. */
export function holdIsOver(suspendedAt: unknown, now: number): boolean {
  const at = instant(suspendedAt);
  return Number.isFinite(at) && now - at > PHONE_HOLD_DAYS * DAY;
}

interface LineRow {
  id: string;
  state: string;
  state_changed_at?: string | null;
  phone_number?: string | null;
  twilio_number_sid?: string | null;
  organization: { id: string; hasOrg: boolean; active_addons: unknown };
}

const LINE_FIELDS = ["id", "state", "state_changed_at", "phone_number", "twilio_number_sid", "organization.id", "organization.active_addons"];

function toLine(raw: any): LineRow | null {
  const org = raw?.organization;
  const orgId = idOf(org);
  if (!raw?.id || !orgId) return null;
  const hasOrg = !!org && typeof org === "object" && "active_addons" in org;
  return {
    id: String(raw.id),
    state: String(raw.state ?? ""),
    state_changed_at: raw.state_changed_at ?? null,
    phone_number: raw.phone_number ?? null,
    twilio_number_sid: raw.twilio_number_sid ?? null,
    organization: { id: orgId, hasOrg, active_addons: hasOrg ? org.active_addons : null },
  };
}

const lineSpec = (filter: unknown): BatchSpec => ({ collection: "phone_lines", filter: filter as any, fields: LINE_FIELDS, limit: -1 });

const accountSpec = (filter?: unknown): BatchSpec => ({ collection: "phone_accounts", filter: (filter ?? {}) as any, fields: [...PHONE_ACCOUNT_FIELDS], limit: -1 });

const write = (collection: string, id: string, data: Record<string, unknown>) => getTypedDirectus().request((updateItem as any)(collection, id, data));

/**
 * Release one held number, after reading everything again. Returns true only
 * when the number was removed at Twilio and the line written `released`.
 */
async function releaseOne(candidate: LineRow, now: number): Promise<boolean> {
  const orgId = candidate.organization.id;
  const fresh = await readItemsBatch({
    line: lineSpec({ id: { _eq: candidate.id } }),
    account: accountSpec({ organization: { _eq: orgId } }),
  } as Record<string, BatchSpec>);
  const line = toLine(fresh.line?.[0]);
  const account = fresh.account?.[0] as PhoneAccountRow | undefined;
  // Every one of these is a reason to keep the number.
  if (!line || line.organization.id !== orgId || !line.organization.hasOrg) return false;
  if (phoneAddonsOf(line.organization.active_addons).phone_line) return false;
  if (line.state !== "suspended") return false;
  if (!account || !holdIsOver(account.suspended_at, now)) return false;
  // The line's own date too: a hold date left over from an earlier off period must not end this one early.
  if (!holdIsOver(line.state_changed_at, now)) return false;
  const sid = String(line.twilio_number_sid ?? "");
  if (!line.phone_number || !/^PN[0-9a-f]{32}$/.test(sid)) return false;

  // Reactivate-remove-suspend again is inside releaseNumber; a throw leaves the number held.
  await releaseNumber(orgId, sid);
  const at = new Date().toISOString();
  await write("phone_lines", line.id, { state: "released", state_changed_at: at, phone_number: null, twilio_number_sid: null, show_on_site: false });
  await write("phone_accounts", account.id, { suspended_at: null });
  return true;
}

/** What `onPhoneLineOff` / `onPhoneLineOn` still have to do for this line, from the add-on and what Twilio last said. */
function healFor(line: LineRow, account: PhoneAccountRow | undefined): "off" | "on" | null {
  if (!line.phone_number || (line.state !== "active" && line.state !== "suspended")) return null;
  if (!line.organization.hasOrg) return null; // an unknown add-on state is not acted on
  const on = phoneAddonsOf(line.organization.active_addons).phone_line;
  const twilioSuspended = account?.twilio_subaccount_status === "suspended";
  if (!on) {
    if (line.state === "active") return "off";
    // Suspended, but the hold never started or Twilio has not been told.
    if (account && (!account.suspended_at || (account.twilio_subaccount_sid && !twilioSuspended))) return "off";
    return null;
  }
  if (line.state === "suspended") return "on";
  // Active: behind if Twilio still has the account suspended or the hold was not cleared.
  if (account && (twilioSuspended || account.suspended_at)) return "on";
  return null;
}

/** Calls at or after this instant are the only ones that could make a usage refresh worth it. */
const monthStart = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

export async function sweepPhone(opts: { dry?: boolean; now?: Date } = {}): Promise<PhoneSweep> {
  const dry = opts.dry === true;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const out: PhoneSweep = {
    dry,
    released: 0,
    healedOff: 0,
    healedOn: 0,
    stale: 0,
    recoveredActive: 0,
    recoveredReleased: 0,
    recoveredDeleted: 0,
    usageRefreshed: 0,
    voicemails: 0,
    promptFiles: 0,
    failed: 0,
  };
  const fail = (step: string, e: unknown) => {
    out.failed++;
    console.warn(`[phone-sweep] ${step} failed: ${why(e)}`);
  };

  // One read of every line that is not released, every account, and the voicemails to deliver.
  const read = await readItemsBatch({
    lines: lineSpec({ state: { _in: ["pending", "active", "suspended"] } }),
    accounts: accountSpec(),
    voicemails: {
      collection: "phone_calls",
      filter: { _and: [{ outcome: { _eq: "voicemail" } }, { notified_at: { _null: true } }, { date_created: { _lte: new Date(nowMs - VOICEMAIL_AFTER).toISOString() } }, { date_created: { _gte: new Date(nowMs - VOICEMAIL_UNTIL).toISOString() } }] },
      fields: ["id", "outcome", "notified_at", "notify_claimed_at", "date_created"],
      sort: ["date_created"],
      limit: VOICEMAILS_PER_RUN * 3,
    },
  } as Record<string, BatchSpec>);
  const lines = (read.lines ?? []).map(toLine).filter((l): l is LineRow => !!l && ["pending", "active", "suspended"].includes(l.state));
  const accounts = new Map<string, PhoneAccountRow>((read.accounts ?? []).map((a: any) => [idOf(a.organization), a as PhoneAccountRow]));
  // The query is a first cut; the rule is checked again here, so a store that ignores a filter cannot widen it.
  const voicemails: string[] = (read.voicemails ?? [])
    .filter((c: any) => {
      const at = instant(c.date_created);
      // Claimed within ten minutes: another server is telling them now.
      const claimed = c.notify_claimed_at ? nowMs - instant(c.notify_claimed_at) >= NOTIFY_CLAIM_MS : true;
      return c.outcome === "voicemail" && !c.notified_at && claimed && Number.isFinite(at) && nowMs - at >= VOICEMAIL_AFTER && nowMs - at <= VOICEMAIL_UNTIL;
    })
    .map((c: any) => String(c.id));

  // 1. Release.
  const gone = new Set<string>();
  for (const line of lines) {
    if (line.state !== "suspended" || !holdIsOver(accounts.get(line.organization.id)?.suspended_at, nowMs)) continue;
    if (phoneAddonsOf(line.organization.active_addons).phone_line || !line.organization.hasOrg) continue;
    if (dry) {
      out.released++;
      continue;
    }
    try {
      if (await releaseOne(line, nowMs)) {
        out.released++;
        gone.add(line.id);
      }
    } catch (e) {
      fail("release", e);
    }
  }

  // 2. Heal.
  for (const line of lines) {
    if (gone.has(line.id)) continue;
    const need = healFor(line, accounts.get(line.organization.id));
    if (!need) continue;
    if (dry) {
      if (need === "off") out.healedOff++;
      else out.healedOn++;
      continue;
    }
    try {
      if (need === "off") {
        await onPhoneLineOff(line.organization.id);
        out.healedOff++;
      } else {
        await onPhoneLineOn(line.organization.id);
        out.healedOn++;
      }
    } catch (e) {
      fail("heal", e);
    }
  }

  // 3. Stale purchases.
  for (const line of lines) {
    if (line.state !== "pending" || !isStalePending(line, nowMs)) continue;
    out.stale++;
    if (dry) continue;
    const orgId = line.organization.id;
    try {
      // `recoverStalePurchase` leaves no `claim-…` mark in any branch it finishes; if Twilio cannot be asked it throws and changes nothing.
      const result = await recoverStalePurchase(orgId, line.id);
      if (result === "active") {
        out.recoveredActive++;
        // A purchase Twilio did not confirm may never have got its triggers.
        await ensureUsageTriggers(orgId);
        // The add-on may have gone off while it was pending.
        if (line.organization.hasOrg && !phoneAddonsOf(line.organization.active_addons).phone_line) await onPhoneLineOff(orgId);
      } else if (result === "released") out.recoveredReleased++;
      else out.recoveredDeleted++;
    } catch (e) {
      fail("stale purchase", e);
    }
  }

  // 4. Usage: a line with a call since its last check, and every line whose figures are from an earlier month.
  const thisMonth = now.toISOString().slice(0, 7);
  const active = lines.filter((l) => l.state === "active" && !gone.has(l.id) && accounts.get(l.organization.id)?.twilio_subaccount_sid);
  if (active.length) {
    const checked = active.map((l) => instant(accounts.get(l.organization.id)?.usage_checked_at));
    // A line never checked needs every call of the month; otherwise only those since the oldest check.
    const lower = checked.some((c) => !Number.isFinite(c)) ? monthStart(now) : Math.max(monthStart(now), Math.min(...checked, nowMs)) - BILLED_WITHIN;
    let called = new Map<string, number>();
    try {
      const calls = (await readItemsBatch({
        calls: { collection: "phone_calls", filter: { date_created: { _gte: new Date(lower).toISOString() } }, fields: ["organization", "date_created"], limit: -1 },
      } as Record<string, BatchSpec>)).calls ?? [];
      for (const c of calls) {
        const org = idOf(c.organization);
        const at = instant(c.date_created);
        if (org && Number.isFinite(at)) called.set(org, Math.max(called.get(org) ?? 0, at));
      }
    } catch (e) {
      fail("usage calls", e);
      called = new Map();
    }
    for (const line of active) {
      const orgId = line.organization.id;
      const account = accounts.get(orgId)!;
      const since = instant(account.usage_checked_at);
      // Made again if the first try failed or the limit changed; nothing to do otherwise. Never throws.
      if (!dry) await ensureUsageTriggers(orgId, { account });
      const newMonth = account.usage_month !== thisMonth;
      const newCall = (called.get(orgId) ?? 0) > (Number.isFinite(since) ? since - BILLED_WITHIN : 0);
      if (!newMonth && !newCall) continue;
      if (dry) {
        out.usageRefreshed++;
        continue;
      }
      try {
        await refreshUsage(orgId, { force: true, account, now });
        out.usageRefreshed++;
      } catch (e) {
        fail("usage", e);
      }
    }
  }

  // 5. Voicemails. `deliverVoicemail` claims each, so a second run or a late webhook cannot send it twice.
  for (const id of voicemails.slice(0, VOICEMAILS_PER_RUN)) {
    if (dry) {
      out.voicemails++;
      continue;
    }
    try {
      await deliverVoicemail(id);
      out.voicemails++;
    } catch (e) {
      fail("voicemail", e);
    }
  }

  // 6. Prompt audio no line points to any more.
  try {
    out.promptFiles = await cleanPromptFiles({ now, dry });
  } catch (e) {
    fail("prompt files", e);
  }

  return out;
}
