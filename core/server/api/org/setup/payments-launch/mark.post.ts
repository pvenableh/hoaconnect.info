/**
 * POST /api/org/setup/payments-launch/mark — { orgId, step, done, at?, note? }:
 * a person ticks "Letter sent", "Owners invited" or "No Old Balances", or
 * takes the tick back (spec-payments-onboarding §5.3, §5.4). Marking records
 * what the board did; it invites nobody and sends nothing. Each change is one
 * board-only ledger line.
 *
 * Mark: admin or the Treasurer. Undo: admin or the person who marked it.
 * "No Old Balances" is refused while balances wait for the board.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { LAUNCH_MARK_KEYS, LAUNCH_NOTE_MAX, launchMarksOf } from "#core/shared/home/payments-launch";
import { buildPaymentsLaunchMarkEntry } from "#core/shared/ledger/entries";
import { launchPersonEmail, launchPersonName, launchViewer, paymentsLaunchAnswer, readPaymentsLaunch } from "#core/server/utils/payments-launch";
import { writeAuditEntry } from "#core/server/utils/audit-log";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    step: z.enum(LAUNCH_MARK_KEYS),
    done: z.boolean(),
    at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.").nullish(),
    note: z.string().max(LAUNCH_NOTE_MAX, `Keep the note under ${LAUNCH_NOTE_MAX} characters.`).nullish(),
  })
  .strict();

const refuse = (statusCode: number, message: string, reason?: string) => createError({ statusCode, message, data: { reason: reason ?? null } });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, step, done, note } = parsed.data;

  const ctx = await readPaymentsLaunch(orgId);
  const viewer = await launchViewer(event, ctx);
  const marks = launchMarksOf(ctx.org.payments_launch);
  const current = marks[step];
  const allowed = done || !current ? viewer.canBill : viewer.isAdmin || current.by === viewer.userId;
  if (!allowed) {
    throw refuse(403, done || !current ? "Only an admin or the Treasurer can mark this step." : "Only an admin or the person who marked it can undo it.");
  }
  await requireAnyModule(event, orgId, ["payments"]);
  if (ctx.org.is_demo) throw refuse(403, "The demo community keeps no marks.");

  // Already as asked: the first mark stands, and nothing is written or logged.
  if (done === !!current) return paymentsLaunchAnswer(ctx, viewer);

  const at = parsed.data.at || ctx.today;
  if (done) {
    if (at > ctx.today) throw refuse(422, "That date hasn't happened yet.", "future");
    if (step === "no_old_balances" && (ctx.read.balances ?? []).some((b: any) => b.status === "proposed")) {
      throw refuse(409, "Balances are waiting for the board. Let it decide them first.", "batch_waiting");
    }
  }

  const next = { ...marks };
  if (done) next[step] = { at, by: viewer.userId, note: note?.trim() || null };
  else delete next[step];
  await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId, { payments_launch: next } as never));
  ctx.org.payments_launch = next;

  await writeAuditEntry(
    buildPaymentsLaunchMarkEntry({
      organizationId: orgId,
      organizationName: ctx.org.name ?? null,
      step,
      done,
      at: done ? at : null,
      note: done ? (note?.trim() ?? null) : null,
      actor: { userId: viewer.userId, name: launchPersonName(ctx, viewer.userId) ?? "An admin", email: launchPersonEmail(ctx, viewer.userId) },
      occurredAt: new Date().toISOString(),
    }),
  ).catch((e) => console.error("[payments-launch] ledger write failed:", e));

  return paymentsLaunchAnswer(ctx, viewer);
});
