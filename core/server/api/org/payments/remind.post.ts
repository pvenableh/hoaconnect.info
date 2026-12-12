/**
 * POST /api/org/payments/remind — "Send Reminder Now" for dues
 * (docs/plan-payments-easy.md 4.3; admin Payments' Remind, W10.1).
 *
 *   { orgId, memberIds?: string[], chargeIds?: string[], dryRun?: boolean }
 *
 * Reminds the households named (by billed member, or by charge) of what they
 * owe, with the automatic dues reminder's email (reminder-dues.mjml), its
 * recipients and its suppressions: no reminder for a charge with a bank
 * payment on its way, none while QuickBooks leads, no email in a demo
 * community, and no second reminder of a charge to the same person on the
 * community's same day (`hoa_reminder_log`, which it writes like the tick).
 * `dryRun` plans and sends nothing (the confirm's count).
 *
 *   → { success, dryRun, sent, skipped, failed,
 *       households: [{ memberId, chargeIds, outcome: "sent" | "skipped" | "failed",
 *                      reason?, reasonText?, recipients }] }
 *
 * Whoever can see admin Payments may send it: an admin or a board seat
 * (money:read). Money is read, never written.
 */
import { REMIND_MAX_IDS, remindDuesNow } from "#core/server/utils/remind-now";
import { reminderSchema, sendReminder } from "#core/server/utils/reminders";

const ids = (v: unknown, name: string): string[] => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.trim())) {
    throw createError({ statusCode: 400, message: `${name} must be a list of ids` });
  }
  const out = [...new Set(v.map((x: string) => x.trim()))];
  if (out.length > REMIND_MAX_IDS) throw createError({ statusCode: 400, message: `At most ${REMIND_MAX_IDS} ${name} at once` });
  return out;
};

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await requireMoneyRead(event, typeof body.orgId === "string" ? body.orgId.trim() : "");
  const memberIds = ids(body.memberIds, "memberIds");
  const chargeIds = ids(body.chargeIds, "chargeIds");
  if (!memberIds.length && !chargeIds.length) throw createError({ statusCode: 400, message: "Name a household or a charge" });

  const directus = getTypedDirectus();
  const provisioned = await reminderSchema(directus);
  const result = await remindDuesNow(
    { directus, send: sendReminder, provisioned },
    { orgId, memberIds, chargeIds, dryRun: body.dryRun === true }
  );
  return { success: true, ...result };
});
