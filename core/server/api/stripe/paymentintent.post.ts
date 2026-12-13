import Stripe from 'stripe';
import { STRIPE_APP } from '#core/shared/billing/stripe-app';
import { z } from 'zod';
import type { H3Event } from 'h3';
import { readItem } from '@directus/sdk';
import { aheadMetadata, payIdempotencyKey, payingMemberFor, pickAhead, priceOrRefuse, quoteMetadata, readPayContext, withAhead, type PayContext } from '#core/server/utils/pay-quote';
import { AHEAD_KEY } from '#core/shared/billing/pay-ahead';
import { directChargeApplicationFeeCents, type Quote } from '#core/shared/billing/quote';
import { chargeIdsFromMetadata } from '#core/shared/billing/charge-detail';
import { interestToDate } from '#core/server/utils/interest-to-date';
import { oneUnit } from '#core/shared/money/unit-money';
import { ensureConnectedCustomer, readMemberMethods, readSavedMethod, type SavedMethod } from '#core/server/utils/connected-customer';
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
	// "Use this next time" (spec-payments-owner §3.2): the intent carries the
	// payer's connected customer and `setup_future_usage: 'off_session'`, and
	// the webhook saves the method. `saveCard` is its older name.
	saveMethod: z.boolean().optional(),
	saveCard: z.boolean().optional(),
	// Pay with a saved method (§3.3): our `payment_methods.id`. The server reads
	// the row (the payer's own, active), prices with the method's real type and
	// card funding, and confirms the intent itself.
	savedMethodId: z.string().uuid().optional(),
	// Where Stripe sends the owner back after a redirect (bank verification).
	// Same origin as the request, or it is dropped.
	returnUrl: z.string().url().optional(),
	customer: z.string().optional(),
	organizationId: z.string().uuid().optional(),
	memberId: z.string().uuid().optional(),
	// Dues: the charges ticked. `paymentRequestId` is the legacy one-charge
	// form (today's pay sheet, until package 1.3).
	chargeIds: z.array(z.string().uuid()).max(100).optional(),
	// Pay ahead (spec-payments-owner §2.9): 3, 6 or 12 months of the payer's own
	// dues, made as charges by the webhook only when the payment succeeds.
	aheadMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]).nullish(),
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
	// Older sheets sent this to ask for a destination charge. Every dues
	// payment is now a direct charge on the connected account (D-1): ignored.
	routeDuesToConnect: z.boolean().optional(),
	// Made when the pay sheet opens (docs/spec-payments-owner.md §2.6): part of
	// the idempotency key, so a reopened sheet never gets back a paid intent.
	sheetId: z.string().uuid().optional(),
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
		// Every payment this route makes is a community charge, priced by the
		// quote and routed to the community's account. The old amount-only path
		// went to the platform's account yet carried the community's ids, so the
		// webhook booked it as the member's credit there (review 1.9). AI credits
		// have their own route (api/ai/credits/checkout).
		if (!chargeIds.length && !validatedData.aheadMonths) {
			throw createError({ statusCode: 400, message: 'chargeIds is required', data: { reason: 'no_charges' } });
		}

		const plan = await duesOptions(event, config, stripe, validatedData, organizationId, callerId!, chargeIds);
		const { options: baseOptions, quote: quoted, idempotencyKey, connected } = plan;

		// Add description if provided
		if (validatedData.description) {
			baseOptions.description = validatedData.description;
		}

		// A dues payment always names its method: the fee depends on it. A
		// saved method's own type stands over the body's.
		const paymentType = plan.method;
		baseOptions.payment_method_types = [paymentType];
		if (paymentType === 'us_bank_account' && !plan.saved) {
			baseOptions.payment_method_options = {
				us_bank_account: {
					financial_connections: {
						permissions: ['payment_method'],
					},
				},
			};
		}

		// The payer's connected customer: when saving the method for next time,
		// or paying with one already saved. Nothing else attaches a customer, and
		// a client-named `cus_` is never used.
		if (plan.customerId) baseOptions.customer = plan.customerId;
		if (plan.save && !plan.saved) baseOptions.setup_future_usage = 'off_session';

		let paymentIntent: Stripe.PaymentIntent;
		if (plan.saved) {
			// Confirmed here (§3.3): the owner pressed Pay on the sheet. A saved bank
			// account confirmed on-session needs a mandate: the owner accepts it
			// online, now, from this request.
			baseOptions.payment_method = plan.saved.stripePaymentMethodId;
			baseOptions.confirm = true;
			const returnUrl = sameOriginUrl(event, validatedData.returnUrl);
			if (returnUrl) baseOptions.return_url = returnUrl;
			if (paymentType === 'us_bank_account') {
				baseOptions.mandate_data = {
					customer_acceptance: {
						type: 'online',
						online: {
							ip_address: getRequestIP(event, { xForwardedFor: true }) || '0.0.0.0',
							user_agent: getHeader(event, 'user-agent') || 'unknown',
						},
					},
				};
			}
			paymentIntent = await stripe.paymentIntents.create(baseOptions, { ...connected, ...(idempotencyKey ? { idempotencyKey } : {}) });
		} else {
			paymentIntent = validatedData.paymentIntentId
				? await updateDuesIntent(stripe, validatedData.paymentIntentId, baseOptions, plan.chargeIds, connected, validatedData.sheetId)
				: await stripe.paymentIntents.create(baseOptions, { ...connected, ...(idempotencyKey ? { idempotencyKey } : {}) });
		}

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
			// A direct charge on the community's account (D-1): Stripe.js loads
			// with `{ stripeAccount }` to confirm it.
			connectAccountId: connected.stripeAccount,
			status: paymentIntent.status,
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
 * sheet). It must be this member's, for these charges or made by the same sheet
 * (the owner changed the ticks), and still unconfirmed.
 */
async function updateDuesIntent(
	stripe: Stripe,
	intentId: string,
	o: Stripe.PaymentIntentCreateParams,
	chargeIds: string[],
	connected: { stripeAccount: string },
	sheetId?: string,
): Promise<Stripe.PaymentIntent> {
	let pi: Stripe.PaymentIntent;
	try {
		pi = await stripe.paymentIntents.retrieve(intentId, undefined, connected);
	} catch (err: any) {
		// An intent the sheet made before D-1 lives on the platform account, not
		// this one: the sheet starts a new one.
		if (err?.code === 'resource_missing') throw notUpdatable();
		throw err;
	}
	const md = (pi.metadata ?? {}) as Record<string, string>;
	const same = new Set(chargeIdsFromMetadata(md));
	const mine =
		md.organization_id === o.metadata?.organization_id &&
		md.member_id === o.metadata?.member_id &&
		((!!sheetId && md.sheet_id === sheetId) ||
			(same.size === new Set(chargeIds).size && chargeIds.every((id) => same.has(id))));
	if (!mine) throw createError({ statusCode: 404, message: 'No such payment of yours.' });
	if (pi.status !== 'requires_payment_method' && pi.status !== 'requires_confirmation') throw notUpdatable();
	// "Use this next time" is changed on the same intent, so what the owner typed
	// into Stripe's fields stays. A customer can be added but not taken off:
	// switched off, it stays and `setup_future_usage` is cleared, so nothing is
	// saved. Another customer is a different intent.
	const wantCustomer = (o.customer as string | undefined) ?? null;
	const hasCustomer = typeof pi.customer === 'string' ? pi.customer : (pi.customer?.id ?? null);
	if (wantCustomer && hasCustomer && wantCustomer !== hasCustomer) throw notUpdatable();
	return stripe.paymentIntents.update(
		intentId,
		{
			amount: o.amount,
			...(o.description ? { description: o.description } : {}),
			payment_method_types: o.payment_method_types,
			...(o.payment_method_options ? { payment_method_options: o.payment_method_options } : {}),
			...(wantCustomer && !hasCustomer ? { customer: wantCustomer } : {}),
			...(o.setup_future_usage ? { setup_future_usage: o.setup_future_usage } : pi.setup_future_usage ? { setup_future_usage: '' } : {}),
			metadata: { ...clearedKeys(md, o.metadata as Record<string, string>), ...(o.metadata as Record<string, string>) },
			application_fee_amount: o.application_fee_amount ?? 0,
		},
		connected,
	);
}

const notUpdatable = () =>
	createError({
		statusCode: 409,
		message: 'This payment can no longer be changed.',
		data: { reason: 'intent_not_updatable' },
	});

function unitKey(q: Quote, ctx: PayContext): { unit_id?: string } {
	const unit = oneUnit(q.lines.map((l) => ctx.chargeUnits?.[l.chargeId]));
	return unit ? { unit_id: unit } : {};
}

/** Stripe merges metadata: a key the new metadata drops (a `charge_ids_2`…) is unset with "". */
function clearedKeys(had: Record<string, string>, next: Record<string, string> | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	for (const k of Object.keys(had)) if ((/^charge_ids(_\d+)?$/.test(k) || k === 'unit_id' || AHEAD_KEY.test(k)) && !(k in (next ?? {}))) out[k] = '';
	return out;
}

/** A return URL on the request's own origin, else none. */
function sameOriginUrl(event: H3Event, raw?: string): string | undefined {
	if (!raw) return undefined;
	try {
		const url = new URL(raw);
		return url.origin === getRequestURL(event).origin ? url.toString() : undefined;
	} catch {
		return undefined;
	}
}

interface IntentPlan {
	options: Stripe.PaymentIntentCreateParams;
	quote?: Quote;
	idempotencyKey?: string;
	/** The community's connected account: every request is made on it. */
	connected: { stripeAccount: string };
	method: 'card' | 'us_bank_account';
	/** "Use this next time". */
	save: boolean;
	/** The payer's connected customer, when saving or paying with a saved method. */
	customerId?: string;
	saved?: SavedMethod;
	/** The ids priced: the ticked ones and the interest posted up to the day on them (desk spec §16 item 11). */
	chargeIds: string[];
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
 * is 409 `quote_changed`. It is a direct charge on the community's connected
 * account (spec-payments-owner §3.1, D-1): no `transfer_data`, and
 * `application_fee_amount` is `directChargeApplicationFeeCents` (the owner's
 * fee less Stripe's cost, which the community's account pays). The quote's
 * `applicationFeeCents` is the same figure.
 */
async function duesOptions(
	event: H3Event,
	config: ReturnType<typeof useRuntimeConfig>,
	stripe: Stripe,
	data: PaymentIntentBody,
	organizationId: string,
	callerId: string,
	chargeIds: string[],
): Promise<IntentPlan> {
	const memberId = await payingMemberFor(organizationId, callerId, data.memberId, chargeIds);
	// A community charge is paid only where the community collects online: not
	// at the Records level (404 module_off).
	await requireModule(event, organizationId, 'payments');
	if (!chargeIds.length && !data.aheadMonths) {
		throw createError({ statusCode: 400, message: 'chargeIds is required' });
	}
	// Interest up to the day is posted before pricing, so the webhook books it like any line.
	if (chargeIds.length) chargeIds = (await interestToDate(organizationId, memberId, chargeIds)).chargeIds;
	let method = data.method ?? data.paymentType;
	if (!method && !data.savedMethodId) {
		throw createError({ statusCode: 400, message: 'method is required' });
	}
	// While QuickBooks leads (spec-quickbooks.md Decided 6 and 12) no community
	// charge is paid online; the read refuses with 409 quickbooks_leads. A
	// charge mirrored from QuickBooks is refused by the quote (409
	// quickbooks_mirrored). Intents already in flight still book: the webhook
	// is not touched.
	const read = await readPayContext(organizationId, memberId, { ahead: !!data.aheadMonths });
	// Pay ahead (§2.9.3): the months are priced with the bills, one fee in all;
	// the intent carries them in `ahead_*` and nothing is posted until it succeeds.
	const ahead = pickAhead(read, { aheadMonths: data.aheadMonths, amountCents: data.amountCents, forSelf: memberId === callerId });
	const { ctx, ids: aheadIds } = withAhead(read, ahead);

	// Demo guardrail: never create a real charge for a public demo org.
	if (await isDemoOrg(organizationId)) {
		throw createError({ statusCode: 403, message: 'Payments are disabled in the demo.' });
	}

	// Every owner payment is a direct charge on the community's connected
	// account (D-1). No account, or not collecting: refused. There is no
	// platform-charge fallback for dues (D-2).
	if (!ctx.connectAccountId || !ctx.connectChargesEnabled) {
		const message = 'Your community is not set up to take payments online yet.';
		throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: 'not_collecting' } });
	}
	const connected = { stripeAccount: ctx.connectAccountId };

	// The saved method is the payer's own: a representative pays with theirs.
	const saved = data.savedMethodId ? await readSavedMethod(stripe, getTypedDirectus(), { orgId: organizationId, payerId: callerId, savedMethodId: data.savedMethodId, connected }) : undefined;
	if (saved) method = saved.type;
	const q = priceOrRefuse(ctx, { chargeIds: [...chargeIds, ...aheadIds], amountCents: data.amountCents, method: method!, ...(saved ? { cardFunding: saved.funding } : {}) });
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
			...aheadMetadata(ahead),
			// The one home the paid charges are billed on; absent when they span several (§17.2).
			...unitKey(q, ctx),
			...(data.sheetId ? { sheet_id: data.sheetId } : {}),
			...(await paidByKeys(memberId, callerId!)),
			// Client metadata is NOT spread here: the webhook books from these
			// keys (kind, org_id, credits, charge_ids…), so they are the server's.
		},
	};

	// The platform's share comes back as the application fee: the owner's fee,
	// or Stripe's cost when that is more, less nothing of the dues
	// (spec-payments-exact §1.4). The community's account pays Stripe.
	const applicationFee = directChargeApplicationFeeCents(q);
	if (applicationFee > 0) options.application_fee_amount = applicationFee;
	options.metadata = { ...options.metadata, connect_account_id: ctx.connectAccountId, charge_type: 'direct' };

	const save = !saved && (data.saveMethod ?? data.saveCard) === true;
	const customerId = saved ? saved.customerId : save ? await payerCustomer(stripe, ctx, organizationId, callerId) : undefined;

	const idempotencyKey = payIdempotencyKey({
		orgId: organizationId,
		memberId,
		chargeIds,
		amountCents: q.totalCents,
		method: method!,
		extra: JSON.stringify([save, saved?.id ?? '', data.email ?? '', data.description ?? '', data.sheetId ?? '', ahead.months ?? 0]),
	});
	return { options, quote: q, idempotencyKey, connected, method: method!, save, chargeIds, ...(customerId ? { customerId } : {}), ...(saved ? { saved } : {}) };
}

/** The payer's customer on the connected account (connected-customer.ts). */
async function payerCustomer(stripe: Stripe, ctx: PayContext, orgId: string, payerId: string): Promise<string> {
	const directus = getTypedDirectus();
	const [member, methods] = await Promise.all([
		directus.request(readItem('hoa_members', payerId, { fields: ['id', 'email', 'first_name', 'last_name'] })) as Promise<{ id: string; email?: string | null; first_name?: string | null; last_name?: string | null } | null>,
		readMemberMethods(directus, orgId, payerId),
	]);
	return ensureConnectedCustomer(stripe, {
		orgId,
		accountId: ctx.connectAccountId!,
		member: { id: payerId, email: member?.email, first_name: member?.first_name, last_name: member?.last_name },
		methods,
	});
}

