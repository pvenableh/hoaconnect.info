/**
 * POST /api/org/setup/launch-kit/[id]/send { clientKey? } — Send to N
 * Households (spec-payments-onboarding §4.7). Admin or the Treasurer seat
 * (D-157). 409 `not_previewed` before the preview is opened; 409 `kit_changed`
 * when the figures moved since the kit was made. A second press answers the
 * first send and writes nothing.
 *
 * While HOA Connect is private (`OUTBOUND_EMAIL_ONLY_TO`), every address not on
 * the list is held at enqueue (`suppressed: private`), so the answer reads
 * "9 held, 1 sent", never "10 sent".
 */
import { launchForKit } from "#core/server/utils/launch-kit";
import { launchSendDeps, sendLaunchKit } from "#core/server/utils/launch-send";

export default defineEventHandler(async (event) => {
  const { ctx, userId } = await launchForKit(event, String(getRouterParam(event, "id") ?? ""), "write");
  // The kit itself is the replay key: `clientKey` is accepted for the client's sake and not needed.
  await readBody(event).catch(() => null);
  return sendLaunchKit(ctx, userId, await launchSendDeps());
});
