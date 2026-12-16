/**
 * What the phone line tells people (docs/spec-phone-line.md §9.2, §12, §14.8).
 * PH.3 made these as stubs so the webhooks and the usage code can call them;
 * PH.7 filled the bodies. Both never throw, and neither logs a transcript, a
 * number or a name: a failure logs its kind and nothing else.
 *
 * Who hears a voicemail is decided once, by `voicemailAudience` over the
 * context `loadAudienceContext` builds (the same two the call list, the
 * recording route and "heard" use). Nobody outside that list gets the bell row,
 * the push or the email.
 *
 * Delivery is once. Directus's update-by-filter is a select then an update, so
 * "set `notify_claimed_at` where it is empty" is not atomic: two webhooks can both
 * select the empty row. The claim below therefore does not trust its own write.
 * Each caller writes a stamp that is its own (the time plus a random few
 * seconds), waits for any other claimer's update to land, reads the row back,
 * and delivers only if the stamp it reads is the one it wrote. Whatever the
 * interleaving, the column ends up holding one stamp, and the stamps differ, so
 * at most one caller sees its own.
 *
 * `notified_at` is written once the people were told. A server that stops in
 * between leaves the claim without it; after ten minutes the claim lapses and
 * the sweep sends once more. That second try writes `notified_at` before it
 * sends, so nobody can be told more than twice, whatever keeps failing.
 */
import { updateItems } from "@directus/sdk";
import { randomInt } from "node:crypto";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { boardSpec, loadAudienceContext, orgToday, readBoard } from "#core/server/utils/phone-state";
import { adminUserIds } from "#core/server/utils/notification-events";
import { notifyUsers } from "#core/server/utils/notify";
import { shouldBlockDemoEmail } from "#core/server/utils/demo";
import { bellExcerpt, voicemailEmail, voicemailPath, voicemailSubject } from "#core/server/utils/phone-voicemail-email";
import { orgTimeZone } from "#core/shared/org-timezone";
import { NOTIFY_CLAIM_MS } from "#core/shared/phone/limits";
import { voicemailAudience } from "#core/shared/phone/audience";
import type { PhoneCallRow } from "#core/shared/phone/types";

/** How the claim waits. Exported so a test can shorten it; production leaves it alone. */
export const claimTuning = {
  /** Longer than the gap between another claimer's select and its update. */
  settleMs: 400,
  /** The random spread added to the claim's time, so two claimers' stamps differ. */
  spreadMs: 10_000,
};

const why = (e: any) => `${e?.name ?? "error"} ${e?.status ?? e?.statusCode ?? e?.code ?? ""}`.trim();
const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") : v ? String(v) : "");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A Directus timestamp as a number; one with no zone is read as UTC. */
function instant(v: unknown): number {
  if (typeof v !== "string" || !v) return NaN;
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(v) ? v : `${v}Z`);
}

const claimFilter = (callId: string, stamp: string | null) => ({
  _and: [{ id: { _eq: callId } }, stamp ? { notify_claimed_at: { _eq: stamp } } : { notify_claimed_at: { _null: true } }, { notified_at: { _null: true } }],
});

const callSpec = (callId: string): BatchSpec => ({
  collection: "phone_calls",
  filter: { id: { _eq: callId } },
  fields: ["id", "organization", "outcome", "from_number", "date_created", "voicemail_for", "board_title", "routed_member", "entry_label", "voicemail_duration", "transcription", "transcription_status", "notified_at", "notify_claimed_at"],
  limit: 1,
});

const orgSpec = (orgId: string): BatchSpec => ({ collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "slug", "timezone", "is_demo"], limit: 1 });

/**
 * Claim the call for delivery: true for exactly one caller. `seen` is the claim
 * the caller read: null, or one that has lapsed. See the header for why the
 * write is followed by a wait and a read-back.
 */
async function claim(callId: string, seen: string | null): Promise<{ won: boolean; stamp: string }> {
  const stamp = new Date(Date.now() + randomInt(0, claimTuning.spreadMs)).toISOString();
  const directus = getTypedDirectus();
  await directus.request((updateItems as any)("phone_calls", { filter: claimFilter(callId, seen), limit: -1 }, { notify_claimed_at: stamp }, { fields: ["id"] }));
  if (claimTuning.settleMs > 0) await sleep(claimTuning.settleMs);
  const held = (await readItemsBatch({ call: callSpec(callId) } as Record<string, BatchSpec>)).call?.[0];
  return { won: !!held && !held.notified_at && instant(held.notify_claimed_at) === instant(stamp), stamp };
}

/** Put a claim back as it was (nothing was sent), only if it is still ours, so the sweep can try again. */
async function release(callId: string, stamp: string, before: string | null): Promise<void> {
  try {
    await getTypedDirectus().request((updateItems as any)("phone_calls", { filter: claimFilter(callId, stamp), limit: -1 }, { notify_claimed_at: before }, { fields: ["id"] }));
  } catch (e) {
    console.warn(`[phone-notify] could not put a voicemail claim back: ${why(e)}`);
  }
}

/** The people were told (or there is nobody to tell): nobody tries again. */
async function finish(callId: string): Promise<void> {
  await getTypedDirectus().request((updateItems as any)("phone_calls", { filter: { id: { _eq: callId } }, limit: -1 }, { notified_at: new Date().toISOString() }, { fields: ["id"] }));
}

/**
 * Deliver one voicemail (bell, push and email together): claim the row, notify
 * the audience, then write `notified_at`. Called by
 * `transcription`, `voicemail-complete` and the sweep.
 */
export async function deliverVoicemail(callId: string): Promise<void> {
  let stamp: string | null = null;
  let before: string | null = null;
  let sent = false;
  let finished = false;
  try {
    if (!callId) return;
    const raw = (await readItemsBatch({ call: callSpec(callId) } as Record<string, BatchSpec>)).call?.[0];
    // Not there, not a voicemail yet, or already delivered: nothing to claim.
    if (!raw || raw.outcome !== "voicemail" || raw.notified_at) return;
    before = raw.notify_claimed_at ?? null;
    // Another server is at it. (`!(… >= …)` so a date that cannot be read is not taken as lapsed.)
    if (before && !(Date.now() - instant(before) >= NOTIFY_CLAIM_MS)) return;
    const orgId = idOf(raw.organization);
    if (!orgId) return;

    const claimed = await claim(callId, before);
    if (!claimed.won) return;
    stamp = claimed.stamp;

    const read = await readItemsBatch({ org: orgSpec(orgId), board: boardSpec(orgId) } as Record<string, BatchSpec>);
    const org = read.org?.[0] ?? {};
    const call: PhoneCallRow = { id: callId, voicemail_for: raw.voicemail_for ?? null, board_title: raw.board_title ?? null, routed_member: idOf(raw.routed_member) || null };
    const { ctx } = await loadAudienceContext(orgId, { today: orgToday(org), board: readBoard(read.board ?? []), routedMemberIds: [call.routed_member] });
    const audience = voicemailAudience(call, ctx);
    if (!audience.userIds.length) {
      // Nobody can hear it, not even an admin: the sweep would find the same.
      console.warn("[phone-notify] a voicemail has no one to tell");
      await finish(callId);
      return;
    }

    const transcript = raw.transcription_status === "completed" ? String(raw.transcription ?? "") : "";
    const email = voicemailEmail({
      community: org.name || "your community",
      from: raw.from_number,
      at: new Date(raw.date_created || Date.now()),
      timeZone: orgTimeZone(org),
      seconds: raw.voicemail_duration,
      label: raw.entry_label,
      forPerson: audience.kind === "person",
      transcript,
      callId,
    });
    const noEmail = await shouldBlockDemoEmail(orgId);
    if (before) {
      // The second and last try: marked first, so a third never starts.
      await finish(callId);
      finished = true;
    }
    sent = true; // From here the people may already have been told: the claim is not put back.
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: audience.userIds,
      category: "phone",
      subject: voicemailSubject(raw.from_number),
      message: bellExcerpt(transcript),
      collection: "phone_calls",
      item: callId,
      path: voicemailPath(callId),
      email: noEmail ? null : email,
    });
  } catch (e) {
    console.warn(`[phone-notify] voicemail delivery failed: ${why(e)}`);
    if (stamp && !sent && !finished) await release(callId, stamp, before);
  }
  // Also after a send that threw: some may have been told. If this write fails, the sweep sends once more.
  if (sent && !finished) await finish(callId).catch((e) => console.warn(`[phone-notify] a told voicemail was not marked: ${why(e)}`));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "January 1": the first of the month after `now`, UTC, as Twilio counts a month. */
export function nextFirst(now: Date): string {
  const m = (now.getUTCMonth() + 1) % 12;
  return `${MONTHS[m]} 1`;
}

/**
 * The words of the 80% and 100% notices (spec §14.8). The email is the ordinary
 * notification layout: heading, a line or two, and one button.
 */
export function usageNotice(event: "alert" | "blocked", now: Date = new Date()) {
  const first = nextFirst(now);
  if (event === "alert") {
    return {
      subject: "Your phone line has used 80% of this month's calls",
      message: `At 100%, callers can only leave a voicemail until ${first}.`,
    };
  }
  return {
    subject: `Your phone line is voicemail only until ${first}`,
    message: `You've used this month's calls. Callers can still leave a voicemail, and calls go through again on ${first}.`,
  };
}

/** The 80% and 100% notices to every admin. Once a month each: `applyUsage` only raises the event once. */
export async function notifyPhoneUsage(orgId: string, event: "alert" | "blocked"): Promise<void> {
  try {
    if (!orgId) return;
    const admins = await adminUserIds(orgId);
    if (!admins.length) return;
    const { subject, message } = usageNotice(event);
    const noEmail = await shouldBlockDemoEmail(orgId);
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: admins,
      category: "phone",
      subject,
      message,
      collection: "phone_accounts",
      item: orgId,
      path: "/admin/phone",
      email: noEmail ? null : { subject, heading: subject, bodyHtml: `<p>${message.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`, cta: { label: "See your phone line", path: "/admin/phone" } },
    });
  } catch (e) {
    console.warn(`[phone-notify] usage notice failed: ${why(e)}`);
  }
}
