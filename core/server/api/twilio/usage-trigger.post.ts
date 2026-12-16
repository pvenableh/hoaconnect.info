/**
 * POST /api/twilio/usage-trigger: Twilio's usage trigger fired
 * (docs/spec-phone-line.md §6.9). A callback: 204, no body. It uses only the
 * signed AccountSid and does not trust `CurrentValue`: it asks Twilio.
 */
import { refreshUsage } from "#core/server/utils/phone-account";
import { twilioRoute } from "#core/server/utils/twilio-webhook";

export default defineEventHandler((event) =>
  twilioRoute(
    event,
    async (ctx) => {
      await refreshUsage(ctx.account.organization, { force: true, account: ctx.account });
      return null;
    },
    { kind: "callback" }
  )
);
