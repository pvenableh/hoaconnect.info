import Stripe from 'stripe';
import { z } from 'zod';
import { modeOfOrg } from '#core/shared/billing/stripe-mode';
// getTypedDirectus, readItem are auto-imported from server/utils/directus.ts

/**
 * Generate a Stripe Connect onboarding / refresh Account Link for an org's
 * Express account, so the user can complete (or continue) onboarding.
 *
 * Body: {
 *   organizationId: uuid,
 *   returnPath?: string,   // app path to return to after onboarding
 *   refreshPath?: string,  // app path Stripe sends to if the link expires
 * }
 *
 * Returns { url } — redirect the browser to it.
 *
 * Auth: admin-only, same gate as connect/account.post.ts — the server verifies
 * the session user is an admin of the target org before minting a link that
 * opens the org's Stripe onboarding (which exposes/edits bank details).
 */

const schema = z.object({
  organizationId: z.string().uuid(),
  returnPath: z.string().startsWith('/').optional(),
  refreshPath: z.string().startsWith('/').optional(),
});

export default defineEventHandler(async (event) => {
  try {
    const config = useRuntimeConfig();
    const body = await readBody(event);
    const { organizationId, returnPath, refreshPath } = schema.parse(body);

    // Security gate: only an admin of the target org may mint its onboarding link.
    await requireAdminAccess(event, organizationId);

    const directus = getTypedDirectus();
    const org = (await directus.request(
      readItem('hoa_organizations', organizationId, {
        // payments_test_mode exists once add-payment-fee-fields is applied (PAYMENT_FEE_FIELDS=1).
        fields: ['id', 'stripe_connect_account_id', ...(paymentModeFieldsOn() ? ['payments_test_mode'] : [])] as any,
      })
    )) as unknown as { id: string; stripe_connect_account_id?: string | null; payments_test_mode?: boolean | null };

    if (!org?.stripe_connect_account_id) {
      throw createError({
        statusCode: 400,
        message: 'Organization has no Connect account yet. Create one first.',
      });
    }

    const appUrl = config.public.appUrl || 'http://localhost:3000';
    const returnUrl = `${appUrl}${returnPath || '/admin/settings?connect=return'}`;
    const refreshUrl = `${appUrl}${refreshPath || '/admin/settings?connect=refresh'}`;

    // The community's own Stripe mode (spec-payments-exact §7): the account was
    // made in it.
    const stripe = getStripeForMode(modeOfOrg(org, isStripeLiveMode()));
    const accountLink = await stripe.accountLinks.create({
      account: org.stripe_connect_account_id,
      return_url: returnUrl,
      refresh_url: refreshUrl,
      type: 'account_onboarding',
    });

    return { url: accountLink.url };
  } catch (error: any) {
    console.error('Connect account-link error:', {
      message: error.message,
      timestamp: new Date().toISOString(),
    });

    if (error.name === 'ZodError') {
      throw createError({ statusCode: 400, message: 'Validation failed', data: error.errors });
    }
    if (error instanceof Stripe.errors.StripeError) {
      throw createError({ statusCode: error.statusCode || 400, message: error.message });
    }
    throw createError({
      statusCode: error.statusCode || 500,
      message: error.message || 'Account link creation failed',
    });
  }
});
