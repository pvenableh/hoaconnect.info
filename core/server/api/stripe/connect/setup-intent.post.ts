import Stripe from 'stripe';
import { STRIPE_APP } from "#core/shared/billing/stripe-app";
import { z } from 'zod';
import { readItems, createItem, updateItem } from '@directus/sdk';
import { modeOfOrg } from '#core/shared/billing/stripe-mode';
import { autopayAuthorizationText } from '#core/shared/billing/autopay-authorization';
import { notifyUsers } from '#core/server/utils/notify';
// getTypedDirectus, requireMembership, isDemoOrg are auto-imported from server/utils

/**
 * Save a payment method for autopay on the org's CONNECTED Stripe account.
 *
 * Two calls from the owner's Autopay card, both as the signed-in member:
 *
 *   POST { organizationId }
 *     → { clientSecret, customerId, setupIntentId }
 *     A SetupIntent on the connected account for a customer that belongs to
 *     this member there (created on first use, remembered on payment_methods).
 *     The client confirms it with Stripe.js, passing the connected account id.
 *
 *   POST { organizationId, setupIntentId, autopay?, autopayScope?, autopayCeiling? }
 *     → { paymentMethodId, last4, brand, type }
 *     After confirmation: reads the SetupIntent back from Stripe (never trusts
 *     a payment method id from the browser), attaches it, and upserts the
 *     payment_methods row. `is_autopay` is set only when `autopay` is true.
 *     Turning autopay on is a written authorization (Reg E 1005.10(b)): the
 *     route stores `autopay_authorized_at` and the exact
 *     `autopay_authorization_text` and emails the owner a copy. Autopay runs
 *     on charge due dates (docs/spec-payments-exact.md §4); scope is `dues`
 *     (default) or `all`, the ceiling optional dollars. No screen yet (2.3).
 *
 * Why the connected account: the billing worker charges autopay off-session
 * as a direct charge on that account (docs/billing-cron.md), and a payment
 * method can only be reused by the account it was saved to.
 *
 * Auth: the session user must be an active member of the org; the row is
 * scoped to THAT member, never to a member id from the body. Demo orgs
 * cannot save methods — nothing in the demo may lead to a real charge.
 */

const schema = z.object({
  organizationId: z.string().uuid(),
  setupIntentId: z.string().startsWith('seti_').optional(),
  autopay: z.boolean().optional(),
  autopayScope: z.enum(['dues', 'all']).optional(),
  autopayCeiling: z.number().positive().max(1_000_000).nullable().optional(),
});

/** The owner keeps a copy of what they agreed to (1005.10(b)). Best-effort: the authorization is already stored. */
async function emailAuthorizationCopy(
  directus: ReturnType<typeof getTypedDirectus>,
  organizationId: string,
  memberId: string,
  orgName: string,
  text: string,
  authorizedAt: string,
): Promise<void> {
  try {
    const [m] = (await directus.request(
      readItems('hoa_members', { filter: { id: { _eq: memberId } }, fields: ['user'], limit: 1 }),
    )) as Array<{ user?: string | { id?: string } | null }>;
    const userId = typeof m?.user === 'string' ? m.user : (m?.user?.id ?? null);
    if (!userId) return;
    const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const when = authorizedAt.slice(0, 10);
    await notifyUsers({
      organizationId,
      recipientUserIds: [userId],
      category: 'payment',
      subject: `Your autopay authorization — ${orgName}`,
      message: `Autopay is on. A copy of what you agreed to on ${when} is in your email.`,
      path: '/payments',
      essential: true,
      email: {
        heading: 'Your autopay authorization',
        subject: `Your autopay authorization — ${orgName}`,
        emailType: 'notice',
        bodyHtml: `<p>Here is a copy of what you agreed to on ${esc(when)}. Keep it for your records.</p><p>${esc(text)}</p>`,
      },
    });
  } catch (e) {
    console.warn('[autopay] authorization copy not sent:', (e as Error).message);
  }
}

export default defineEventHandler(async (event) => {
  try {
    const { organizationId, setupIntentId, autopay, autopayScope, autopayCeiling } = schema.parse(await readBody(event));

    const { memberId } = await requireMembership(event, organizationId);
    await requireModule(event, organizationId, "payments");
    if (!memberId) throw createError({ statusCode: 403, message: 'No member record for this organization' });

    if (await isDemoOrg(organizationId)) {
      throw createError({ statusCode: 403, message: 'Saved payment methods are disabled in the demo.' });
    }

    const directus = getTypedDirectus();
    const [org] = (await directus.request(
      readItems('hoa_organizations', {
        filter: { id: { _eq: organizationId } },
        // payments_test_mode exists once add-payment-fee-fields is applied (PAYMENT_FEE_FIELDS=1).
        fields: [
          'id', 'name', 'stripe_connect_account_id', 'connect_charges_enabled',
          ...(paymentModeFieldsOn() ? ['payments_test_mode'] : []),
        ] as any,
        limit: 1,
      })
    )) as unknown as Array<{ id: string; name?: string | null; stripe_connect_account_id?: string | null; connect_charges_enabled?: boolean | null; payments_test_mode?: boolean | null }>;
    if (!org) throw createError({ statusCode: 404, message: 'Organization not found' });
    // The community's own Stripe mode (spec-payments-exact §7), from the row
    // just read: a test community never reaches a live key.
    const mode = modeOfOrg(org, isStripeLiveMode());
    const stripe = getStripeForMode(mode);
    if (!org.stripe_connect_account_id || !org.connect_charges_enabled) {
      throw createError({ statusCode: 409, message: 'This association is not set up to collect payments online yet.' });
    }
    const connected = { stripeAccount: org.stripe_connect_account_id };

    const [member] = (await directus.request(
      readItems('hoa_members', {
        filter: { id: { _eq: memberId } },
        fields: ['id', 'email', 'first_name', 'last_name'],
        limit: 1,
      })
    )) as Array<{ id: string; email?: string | null; first_name?: string | null; last_name?: string | null }>;

    // One customer per member per connected account; the first payment_methods
    // row that carries one is the memory of it.
    const existingMethods = (await directus.request(
      readItems('payment_methods', {
        filter: { organization: { _eq: organizationId }, member: { _eq: memberId } },
        fields: ['id', 'stripe_customer_id', 'stripe_payment_method_id', 'status'],
        limit: -1,
      })
    )) as Array<{ id: string; stripe_customer_id?: string | null; stripe_payment_method_id?: string | null; status?: string | null }>;

    let customerId = existingMethods.find((m) => m.stripe_customer_id)?.stripe_customer_id ?? null;
    if (customerId) {
      const c = await stripe.customers.retrieve(customerId, connected);
      if ((c as Stripe.DeletedCustomer).deleted) customerId = null;
    }
    // Step 2 belongs to the customer step 1 made: the first save has no row to
    // remember it by, so take it from the SetupIntent itself, after checking
    // that this member in this community made it (its metadata).
    if (setupIntentId && !customerId) {
      const made = await stripe.setupIntents.retrieve(setupIntentId, connected);
      if (made.metadata?.member_id !== memberId || made.metadata?.organization_id !== organizationId) {
        throw createError({ statusCode: 403, message: 'That SetupIntent belongs to another customer' });
      }
      customerId = typeof made.customer === 'string' ? made.customer : (made.customer?.id ?? null);
    }
    if (!customerId) {
      const customer = await stripe.customers.create(
        {
          email: member?.email || undefined,
          name: [member?.first_name, member?.last_name].filter(Boolean).join(' ') || undefined,
          metadata: { app: STRIPE_APP, organization_id: organizationId, member_id: memberId },
        },
        connected
      );
      customerId = customer.id;
    }

    // ── Step 1: hand the client a SetupIntent to confirm ───────────────────
    if (!setupIntentId) {
      const setupIntent = await stripe.setupIntents.create(
        {
          customer: customerId,
          payment_method_types: ['card', 'us_bank_account'],
          usage: 'off_session',
          metadata: { app: STRIPE_APP, organization_id: organizationId, member_id: memberId },
        },
        connected
      );
      return {
        clientSecret: setupIntent.client_secret,
        customerId,
        setupIntentId: setupIntent.id,
        connectAccountId: org.stripe_connect_account_id,
        // Stripe.js confirms it with the publishable key of this mode.
        livemode: mode === 'live',
      };
    }

    // ── Step 2: the client confirmed; record the method ────────────────────
    const setupIntent = await stripe.setupIntents.retrieve(setupIntentId, { expand: ['payment_method'] }, connected);
    if (setupIntent.customer !== customerId) {
      throw createError({ statusCode: 403, message: 'That SetupIntent belongs to another customer' });
    }
    if (setupIntent.status !== 'succeeded' || !setupIntent.payment_method) {
      throw createError({ statusCode: 409, message: `Payment method not confirmed (${setupIntent.status})` });
    }
    const pm = setupIntent.payment_method as Stripe.PaymentMethod;
    const type: 'card' | 'us_bank_account' = pm.type === 'us_bank_account' ? 'us_bank_account' : 'card';
    const last4 = (type === 'card' ? pm.card?.last4 : pm.us_bank_account?.last4) ?? null;
    const brand = (type === 'card' ? pm.card?.brand : pm.us_bank_account?.bank_name) ?? null;

    const authorizedAt = new Date().toISOString();
    const methodLabel = `${type === 'card' ? (brand ?? 'card') : `${brand ?? 'bank'} account`} ending ${last4 ?? '????'}`;
    const authorizationText = autopay
      ? autopayAuthorizationText({ orgName: org.name || 'your association', scope: autopayScope ?? 'dues', ceiling: autopayCeiling ?? null, methodLabel })
      : null;

    const row = {
      organization: organizationId,
      member: memberId,
      stripe_customer_id: customerId,
      stripe_payment_method_id: pm.id,
      type,
      last4,
      brand,
      status: 'active' as const,
      ...(autopay
        ? {
            is_autopay: true,
            autopay_scope: autopayScope ?? 'dues',
            autopay_ceiling: autopayCeiling ?? null,
            autopay_authorized_at: authorizedAt,
            autopay_authorization_text: authorizationText,
          }
        : {}),
    };

    const existing = existingMethods.find((m) => m.stripe_payment_method_id === pm.id);
    const saved = existing
      ? ((await directus.request(updateItem('payment_methods', existing.id, row))) as { id: string })
      : ((await directus.request(createItem('payment_methods', row))) as { id: string });

    // Autopay picks one method per member: enabling this one turns the rest off.
    if (autopay) {
      for (const m of existingMethods) {
        if (m.id !== saved.id) await directus.request(updateItem('payment_methods', m.id, { is_autopay: false }));
      }
      await emailAuthorizationCopy(directus, organizationId, memberId, org.name || 'your association', authorizationText!, authorizedAt);
    }

    return { id: saved.id, paymentMethodId: pm.id, customerId, type, last4, brand };
  } catch (error: any) {
    if (error.name === 'ZodError') {
      throw createError({ statusCode: 400, message: 'Validation failed', data: error.errors });
    }
    if (error instanceof Stripe.errors.StripeError) {
      throw createError({ statusCode: error.statusCode || 400, message: error.message });
    }
    throw error;
  }
});
