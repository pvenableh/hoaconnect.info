import Stripe from 'stripe';
import { STRIPE_APP } from '#core/shared/billing/stripe-app';
import { z } from 'zod';
import type { H3Event } from 'h3';
import { readItem } from '@directus/sdk';
import { payIdempotencyKey, payingMemberFor, priceOrRefuse, quoteMetadata, readPayContext } from '#core/server/utils/pay-quote';
import type { Quote } from '#core/shared/billing/quote';
// getTypedDirectus is auto-imported from server/utils/directus.ts

const SUPPORTED_PAYMENT_TYPES = ['card', 'us_bank_account'] as const;
const SUPPORTED_CURRENCIES = ['usd'] as const;
const MIN_AMOUNT = 50; // 50 cents minimum
const MAX_AMOUNT = 999999999; // $9,999,999.99 maximum

// Validation schema
const paymentIntentSchema = z.object({
	// The amount is the browser's only on a non-dues payment. A dues payment is
	// priced by the server (docs/spec-payments-exact.md §1.3): a dues `amount`
	// is ignored.
	amount: z
		.number()
		.int()
		.min(MIN_AMOUNT, `Amount must be at least $${MIN_AMOUNT / 100}`)
		.max(MAX_AMOUNT, `Amount cannot exceed $${MAX_AMOUNT / 100}`)
		.optional(),
	email: z.string().email('Invalid email address'),
	paymentType: z.enum(SUPPORTED_PAYMENT_TYPES).optional(),
	currency: z.enum(SUPPORTED_CURRENCIES).default('usd'),
	saveCard: z.boolean().optional(),
	customer: z.string().optional(),
	organizationId: z.string().uuid().optional(),
	memberId: z.string().uuid().optional(),
	// Dues: the charges ticked. `paymentRequestId` is the legacy one-charge
	// form (today's pay sheet, until package 1.3).
	chargeIds: z.array(z.string().uuid()).min(1).max(100).optional(),
	paymentRequestId: z.string().uuid().optional(),
	method: z.enum(SUPPORTED_PAYMENT_TYPES).optional(),
	// "Pay a different amount" (Phase 2); absent = everything the charges owe.
	amountCents: z.number().int().positive().nullish(),
	// The total the sheet showed; a different server total is 409 quote_changed.
	quoteTotalCents: z.number().int().nonnegative().optional(),
	// One intent per sheet: when the method changes the sheet sends the intent it
	// already has and this route updates it (amount, fee, method) instead of
	// making another. Not updatable any more (confirmed, cancelled) is 409
	// `intent_not_updatable`; the sheet then starts a new one.
	paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]+$/).optional(),
	description: z.string().optional(),
	metadata: z.record(z.any()).optional(),
	// Stripe Connect: when true (and the org has an active connected account),
	// route this dues payment to the association's connected account as a
	// destination charge. Set ONLY by the resident dues flow — SaaS
	// subscription billing must never set this.
	routeDuesToConnect: z.boolean().optional(),
});

type PaymentIntentBody = z.infer<typeof paymentIntentSchema>;

export default defineEventHandler(async (event) => {
	let stripe: Stripe;

	try {
		// Get runtime config
		const config = useRuntimeConfig();

		// A resident paying their own community's charge, and nobody else.
		// Until 2026-11-12 this route had no session check at all and took the
		// organization, member, charge, customer and webhook metadata from the
		// body — so anyone could have the webhook book a payment against another
		// community's charges, or tag an intent as an AI-credit purchase.
		await requireUserSession(event);

		// Read and validate request body
		const body = await readBody(event);

		console.log('Payment Intent Request:', {
			...body,
			timestamp: new Date().toISOString(),
		});

		// Validate input
		const validatedData = paymentIntentSchema.parse(body);

		// The community is required and the caller must be an active member of
		// it (the same check as connect/setup-intent). The member id is the
		// caller's own, never the body's, unless the named charges are ones they
		// manage for a unit's owner (core/shared/billing/managed.ts): that
		// payment books to the owner, and says who paid.
		const organizationId = validatedData.organizationId;
		if (!organizationId) {
			throw createError({ statusCode: 400, message: 'organizationId is required' });
		}
		const membership = await requireMembership(event, organizationId);
		const callerId = membership.memberId;

		// The community's own Stripe mode (spec-payments-exact §7): a test
		// community never reaches a live key, a live one never a test key.
		const { stripe: client, mode } = await getStripeFor(organizationId);
		stripe = client;

		const chargeIds = validatedData.chargeIds ?? (validatedData.paymentRequestId ? [validatedData.paymentRequestId] : []);
		const isDues = chargeIds.length > 0 || !!validatedData.routeDuesToConnect;

		const { options: baseOptions, quote: quoted, idempotencyKey } = isDues
			? await duesOptions(event, config, validatedData, organizationId, callerId, chargeIds)
			: await platformOptions(validatedData, organizationId, callerId, config);

		// Add description if provided
		if (validatedData.description) {
			baseOptions.description = validatedData.description;
		}

		// Configure payment method types based on paymentType (a dues payment
		// always names its method: the fee depends on it)
		const paymentType = isDues ? (validatedData.method ?? validatedData.paymentType) : validatedData.paymentType;
		if (paymentType === 'card') {
			baseOptions.payment_method_types = ['card'];
			if (validatedData.saveCard) {
				baseOptions.setup_future_usage = 'on_session';
			}
		} else if (paymentType === 'us_bank_account') {
			baseOptions.payment_method_types = ['us_bank_account'];
			baseOptions.payment_method_options = {
				us_bank_account: {
					financial_connections: {
						permissions: ['payment_method'],
					},
				},
			};
		} else {
			// Allow all payment methods
			baseOptions.automatic_payment_methods = {
				enabled: true,
			};
		}

		// A client-named `customer` is not attached: nothing in the app sends one,
		// and any `cus_` id would let an intent be confirmed with another
		// customer's saved payment methods.

		// Create the payment intent
		const paymentIntent =
			isDues && validatedData.paymentIntentId
				? await updateDuesIntent(stripe, validatedData.paymentIntentId, baseOptions, chargeIds)
				: await stripe.paymentIntents.create(baseOptions, idempotencyKey ? { idempotencyKey } : undefined);

		// Log successful creation
		console.log('Payment Intent Created:', {
			id: paymentIntent.id,
			amount: paymentIntent.amount,
			currency: paymentIntent.currency,
			email: validatedData.email,
			payment_type: paymentType || 'automatic',
			timestamp: new Date().toISOString(),
		});

		// Return success response
		return {
			clientSecret: paymentIntent.client_secret,
			id: paymentIntent.id,
			amount: paymentIntent.amount,
			currency: paymentIntent.currency,
			// The sheet loads Stripe.js with the publishable key of this mode.
			livemode: mode === 'live',
			...(quoted ? { quote: quoted } : {}),
		};
	} catch (error: any) {
		// Log the error
		console.error('Payment Intent Error:', {
			message: error.message,
			code: error.code,
			type: error.type,
			stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
			timestamp: new Date().toISOString(),
		});

		// Handle Zod validation errors
		if (error.name === 'ZodError') {
			throw createError({
				statusCode: 400,
				message: 'Validation failed',
				data: error.errors,
			});
		}

		// The route's own refusals (401, 403, 404, 409 with a reason) go out as
		// they were made, so the pay sheet can say why.
		if (!(error instanceof Stripe.errors.StripeError) && error?.statusCode >= 400 && error.statusCode < 500) {
			throw error;
		}

		// Handle Stripe specific errors
		if (error instanceof Stripe.errors.StripeError) {
			throw createError({
				statusCode: error.statusCode || 400,
				message: error.message,
				data: {
					code: error.code,
					type: error.type,
					param: error.param,
				},
			});
		}

		// Handle other errors
		throw createError({
			statusCode: error.statusCode || 500,
			message:
				process.env.NODE_ENV === 'development'
					? `Payment intent creation failed: ${error.message}`
					: 'Payment intent creation failed',
			data:
				process.env.NODE_ENV === 'development'
					? {
							details: error.message,
						}
					: undefined,
		});
	}
});

/**
 * The sheet's own intent, repriced for a new method (spec §1.3: one intent per
 * sheet). It must be this member's, for these charges, and still unconfirmed.
 */
async function updateDuesIntent(
	stripe: Stripe,
	intentId: string,
	o: Stripe.PaymentIntentCreateParams,
	chargeIds: string[],
): Promise<Stripe.PaymentIntent> {
	const pi = await stripe.paymentIntents.retrieve(intentId);
	const md = (pi.metadata ?? {}) as Record<string, string>;
	const same = new Set(String(md.charge_ids ?? '').split(',').filter(Boolean));
	const mine =
		md.organization_id === o.metadata?.organization_id &&
		md.member_id === o.metadata?.member_id &&
		same.size === new Set(chargeIds).size &&
		chargeIds.every((id) => same.has(id));
	if (!mine) throw createError({ statusCode: 404, message: 'No such payment of yours.' });
	if (pi.status !== 'requires_payment_method' && pi.status !== 'requires_confirmation') {
		throw createError({
			statusCode: 409,
			message: 'This payment can no longer be changed.',
			data: { reason: 'intent_not_updatable' },
		});
	}
	return stripe.paymentIntents.update(intentId, {
		amount: o.amount,
		...(o.description ? { description: o.description } : {}),
		payment_method_types: o.payment_method_types,
		...(o.payment_method_options ? { payment_method_options: o.payment_method_options } : {}),
		metadata: o.metadata,
		...(pi.transfer_data?.destination ? { application_fee_amount: o.application_fee_amount ?? 0 } : {}),
	});
}

interface IntentPlan {
	options: Stripe.PaymentIntentCreateParams;
	quote?: Quote;
	idempotencyKey?: string;
}

const statementDescriptor = (config: ReturnType<typeof useRuntimeConfig>) =>
	config.public.companyName?.substring(0, 22) || 'HOA Connect';

/** Who is paying for the owner, for the receipt and the ledger. */
async function paidByKeys(memberId: string, callerId: string): Promise<Record<string, string>> {
	if (memberId === callerId) return {};
	const payer = (await getTypedDirectus().request(
		readItem('hoa_members', callerId, { fields: ['first_name', 'last_name'] })
	)) as { first_name?: string | null; last_name?: string | null } | null;
	return {
		paid_by_member_id: callerId,
		paid_by_name: [payer?.first_name, payer?.last_name].filter(Boolean).join(' ').trim().slice(0, 200) || "The owner's representative",
	};
}

/**
 * A community charge (docs/spec-payments-exact.md §1.3). Membership, then
 * `requireModule('payments')`, then the QuickBooks lead lock (inside the one
 * batched read), then the demo guard. The server prices it through the quote
 * and charges exactly the quote's total; a total the sheet showed that differs
 * is 409 `quote_changed`. The 2% platform fee is gone: on a destination charge
 * `application_fee_amount` is the quote's (rule 7).
 */
async function duesOptions(
	event: H3Event,
	config: ReturnType<typeof useRuntimeConfig>,
	data: PaymentIntentBody,
	organizationId: string,
	callerId: string | null | undefined,
	chargeIds: string[],
): Promise<IntentPlan> {
	const memberId = await payingMemberFor(organizationId, callerId, data.memberId, chargeIds);
	// A community charge is paid only where the community collects online: not
	// at the Records level (404 module_off).
	await requireModule(event, organizationId, 'payments');
	if (!chargeIds.length) {
		throw createError({ statusCode: 400, message: 'chargeIds is required' });
	}
	const method = data.method ?? data.paymentType;
	if (!method) {
		throw createError({ statusCode: 400, message: 'method is required' });
	}
	// While QuickBooks leads (spec-quickbooks.md Decided 6 and 12) no community
	// charge is paid online; the read refuses with 409 quickbooks_leads. A
	// charge mirrored from QuickBooks is refused by the quote (409
	// quickbooks_mirrored). Intents already in flight still book: the webhook
	// is not touched.
	const ctx = await readPayContext(organizationId, memberId);

	// Demo guardrail: never create a real charge for a public demo org.
	if (await isDemoOrg(organizationId)) {
		throw createError({ statusCode: 403, message: 'Payments are disabled in the demo.' });
	}

	const q = priceOrRefuse(ctx, { chargeIds, amountCents: data.amountCents, method });
	if (data.quoteTotalCents != null && data.quoteTotalCents !== q.totalCents) {
		throw createError({
			statusCode: 409,
			statusMessage: 'The amount changed. Check it and pay again.',
			message: 'The amount changed. Check it and pay again.',
			data: { reason: 'quote_changed', quote: q },
		});
	}
	if (data.amount != null && data.amount !== q.totalCents) {
		// The legacy sheet still sends its own total; the server's stands.
		console.warn('paymentintent: dues amount from the browser ignored', { sent: data.amount, priced: q.totalCents });
	}

	const options: Stripe.PaymentIntentCreateParams = {
		amount: q.totalCents,
		currency: data.currency,
		receipt_email: data.email,
		statement_descriptor: statementDescriptor(config),
		metadata: {
			app: STRIPE_APP, // the Stripe account is Hue's, shared — the webhook books only tagged/org intents
			environment: process.env.NODE_ENV || 'development',
			organization_id: organizationId,
			member_id: memberId,
			// The webhook books one named charge from this key until package 1.2
			// reads charge_ids.
			payment_request_id: chargeIds.length === 1 ? chargeIds[0]! : '',
			...quoteMetadata(q, ctx.fee, chargeIds),
			...(await paidByKeys(memberId, callerId!)),
			// Client metadata is NOT spread here: the webhook books from these
			// keys (kind, org_id, credits, charge_ids…), so they are the server's.
		},
	};

	// Stripe Connect: a destination charge to the association's connected
	// account, read server-side from the org (never from the client). Falls
	// back to a platform charge if the org has no active connected account yet.
	if (data.routeDuesToConnect) {
		if (ctx.connectAccountId && ctx.connectChargesEnabled) {
			options.transfer_data = { destination: ctx.connectAccountId };
			if (q.applicationFeeCents > 0) options.application_fee_amount = q.applicationFeeCents;
			options.metadata = { ...options.metadata, connect_account_id: ctx.connectAccountId };
		} else {
			console.warn(`routeDuesToConnect set but org ${organizationId} has no active connected account; using platform charge`);
		}
	}

	const idempotencyKey = payIdempotencyKey({ orgId: organizationId, memberId, chargeIds, amountCents: q.totalCents, method });
	return { options, quote: q, idempotencyKey };
}

/** A payment that is not a community charge: the amount is the body's, as before. */
async function platformOptions(
	data: PaymentIntentBody,
	organizationId: string,
	callerId: string | null | undefined,
	config: ReturnType<typeof useRuntimeConfig>,
): Promise<IntentPlan> {
	if (!callerId || (data.memberId && data.memberId !== callerId)) {
		throw createError({ statusCode: 403, message: 'You can only pay your own charges.' });
	}
	if (data.amount == null) {
		throw createError({ statusCode: 400, message: 'amount is required' });
	}
	// Demo guardrail: never create a real charge for a public demo org.
	if (await isDemoOrg(organizationId)) {
		throw createError({ statusCode: 403, message: 'Payments are disabled in the demo.' });
	}
	return {
		options: {
			amount: data.amount,
			currency: data.currency,
			receipt_email: data.email,
			statement_descriptor: statementDescriptor(config),
			metadata: {
				app: STRIPE_APP,
				environment: process.env.NODE_ENV || 'development',
				created_at: new Date().toISOString(),
				organization_id: organizationId,
				member_id: callerId,
				payment_request_id: '',
			},
		},
	};
}
