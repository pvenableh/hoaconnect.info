/**
 * POST /api/org/money/reminders — "Send Reminder Now" (docs/spec-payments-desk.md
 * §5.4, D-25): `{ orgId, memberIds (≤ 500), note? (≤ 500), dryRun? }`.
 *
 * An admin, a board seat (money:enter) or a manager with `billing`; the
 * payments module; refused while QuickBooks leads. One reminder per household
 * per day, with the automatic dues reminder's email and rules
 * (core/server/utils/remind-now.ts): a charge with a bank payment on its way,
 * or a home whose paid-ahead credit is waiting, is left out. Each reminded
 * charge is stamped (`metadata.reminders.manual`) in one update; the stamp is
 * beside the scheduled stages, so those still go out on their days.
 * `dryRun` plans and sends nothing (the confirm's count and amounts).
 *
 *   → { success, dryRun, sent, failed, skipped: { today, noEmail, nothingOwed, onItsWay, paidAhead },
 *       households: [{ memberId, chargeIds, outcome, reason?, reasonText?, owedCents }] }
 */
import * as sdk from "@directus/sdk";
import { REMIND_MAX_IDS, remindDuesNow } from "#core/server/utils/remind-now";
import { reminderSchema, sendReminder } from "#core/server/utils/reminders";
import { payLinkHrefs } from "#core/server/utils/pay-links";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import type { RemindSkipReason } from "#core/shared/reminders/remind-now";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const read = await readItemsBatch({ members: orgMembersSpec(orgId) });
  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  await requireNoAccountingLead(orgId);

  const raw: unknown = body.memberIds;
  if (!Array.isArray(raw) || !raw.length || raw.some((x) => typeof x !== "string" || !x.trim())) {
    throw createError({ statusCode: 400, message: "Pick at least one household." });
  }
  const memberIds = [...new Set(raw.map((x: string) => x.trim()))];
  if (memberIds.length > REMIND_MAX_IDS) throw createError({ statusCode: 400, message: `At most ${REMIND_MAX_IDS} households at once.` });
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) throw createError({ statusCode: 400, message: "Keep the note under 500 characters." });
  const dryRun = body.dryRun === true;

  const directus = getTypedDirectus();
  const provisioned = await reminderSchema(directus);
  const result = await remindDuesNow(
    { directus, send: sendReminder, provisioned, payLinks: (org, ids) => payLinkHrefs(org, ids, "email") },
    { orgId, memberIds, chargeIds: [], dryRun, note: note || undefined },
  );

  if (!dryRun) await stamp(directus, result.households.filter((h) => h.outcome === "sent").flatMap((h) => h.remindedChargeIds), String((session.user as { id?: unknown }).id ?? ""));

  const count = (r: RemindSkipReason) => result.households.filter((h) => h.outcome === "skipped" && h.reason === r).length;
  return {
    success: true,
    dryRun,
    sent: result.sent,
    failed: result.failed,
    skipped: {
      today: count("reminded_today"),
      noEmail: count("no_account"),
      nothingOwed: count("nothing_owed"),
      onItsWay: count("on_its_way"),
      paidAhead: count("paid_ahead"),
    },
    households: result.households.map(({ memberId, chargeIds, outcome, reason, reasonText, owedCents }) => ({ memberId, chargeIds, outcome, reason, reasonText, owedCents })),
  };
});

/** One read, one batched update: each reminded charge says who reminded it, and when. */
async function stamp(directus: any, chargeIds: string[], by: string) {
  if (!chargeIds.length) return;
  const at = new Date().toISOString();
  try {
    const rows = ((await directus.request(
      (sdk as any).readItems("payment_requests", { filter: { id: { _in: chargeIds } }, fields: ["id", "metadata"], limit: -1 }),
    )) ?? []) as Array<{ id: string; metadata?: any }>;
    const patches = rows.map((r) => {
      const meta = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
      return {
        id: r.id,
        reminder_sent: true,
        reminder_sent_at: at,
        metadata: { ...meta, reminders: { ...(meta.reminders ?? {}), manual: { at, how: "manual", by } } },
      };
    });
    if (patches.length) await directus.request((sdk as any).updateItemsBatch("payment_requests", patches));
  } catch (e) {
    // The reminders went; a missing stamp only loses "last reminded".
    console.warn("[money/reminders] stamp failed", (e as Error).message);
  }
}
