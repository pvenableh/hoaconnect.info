import Stripe from 'stripe';
import { createItem, updateItem, readItems } from '@directus/sdk';
import type { AcaciaInvoice } from '#core/server/utils/stripe';
import type { PaymentTransaction } from '#core/types/directus';
import { buildPaymentRecordedEntry, buildPaymentRefundedEntry } from '#core/shared/ledger/entries';
import { planChargeRefund } from '#core/shared/billing/refund';
import { splitIntentFee, splitRefundForFee } from '#core/shared/billing/fee-booking';
import { feeRefundedOf, refundFromMetadata, splitDelta } from '#core/shared/billing/refund-lines';
import { eventModeRefusal, modeOfLivemode, modeOfOrg, type StripeMode } from '#core/shared/billing/stripe-mode';
import { accountRefusal, isDuesObject, type EventVia } from '#core/shared/billing/webhook-guards';
import { BANK_FEED_EVENT_PREFIX, handleBankFeedEvent } from '#core/server/bank/stripe-events';
import { claimEvent, settleEvent, type Claim } from '#core/server/utils/stripe-event-ledger';
import { countPayLinkCardFailure, isPayLinkPayment, sendPayLinkOnItsWay, sendPayLinkReceipt } from '#core/server/utils/pay-link-receipt';
import { bookedMetadata, chargeIdsFromMetadata, withChargeIds } from '#core/shared/billing/charge-detail';
import { allocateTransaction, allocationDate, allocationsByFund, completeBooking, readOnlineBooking, rebookReversal, reverseTransaction } from '#core/server/utils/allocations';
import { postPayAhead } from '#core/server/utils/pay-ahead';
import { bookPayout } from '#core/server/utils/payouts';
import { markPayoutAccountRemoved, upsertPayoutAccount } from '#core/server/utils/payout-accounts';
import { isUsdBankAccount } from '#core/shared/funds/payout-accounts';
import { payAheadFromMetadata } from '#core/shared/billing/pay-ahead';
import { registerWalletDomains, walletHostsFor } from '#core/server/utils/wallet-domains';
import { stripeCostOf, utcDayOfUnix } from '#core/shared/billing/fee-booking';
import { ALLOCATION_MARK, BACKFILL_TX_FIELDS, isAllocationBooking } from '#core/shared/funds/backfill';
import { fundsDedupeKeysOn, isRecordNotUnique } from '#core/shared/funds/dedupe';
import { operatingFundId } from '#core/server/utils/funds';
import { responsibleUnit, type UnitLink } from '#core/shared/money/unit-money';
import type { AllocLine } from '#core/shared/funds/allocate';
import { isUnfinishedCheckout } from '#core/server/utils/platform-checkout';
import { orgStatusForStripeSubscription } from '#core/shared/billing/subscription-status';
import { isHoaConnectObject } from '#core/shared/billing/stripe-app';
import { activeAddonsFromPrices } from '#core/shared/billing/addons';
import { addonPriceIds } from '#core/server/utils/addon-prices';
import { pauseConnectionsForAddonChange } from '#core/server/connections/pause';
import { phoneAddonsAfterReconcile } from '#core/shared/phone/addons';
import { applyPhoneAddonChange } from '#core/server/utils/phone-lifecycle';
import { postLedgerSafely } from "#core/server/utils/ledger-post";
// Note: getTypedDirectus is auto-imported from server/utils/directus.ts in Nuxt 4

export default defineEventHandler(async (event) => {
	let stripe: Stripe;
	// The verified event, for the support entry if handling it throws (Phase 3).
	let verified: { id: string; type: string } | null = null;
	// The event ledger's claim (spec-pay-link §7.1), settled on the way out.
	let ledgerClaim: Claim = { ledger: false };
	let settledOrg: string | null = null;
	let inFlight = false;

	try {
		// Get the webhook signature from headers
		const sig = getHeader(event, 'stripe-signature');
		if (!sig) {
			throw createError({
				statusCode: 400,
				message: 'Missing stripe-signature header',
			});
		}

		// Get raw body for signature verification
		const body = await readRawBody(event);
		if (!body) {
			throw createError({
				statusCode: 400,
				message: 'Missing request body',
			});
		}

		// Verify webhook signature. Stripe makes events on Hue's own account and
		// events on connected accounts (Connect) separate endpoints, each with its
		// own signing secret, both pointed at this route. Both modes' endpoints
		// come here: a test community's events are test-mode events even when the
		// platform is live (spec-payments-exact §7). Accept any of them.
		const webhookSecrets = getStripeWebhookSecrets();
		if (webhookSecrets.length === 0) {
			throw createError({
				statusCode: 500,
				message: 'Webhook secret not configured',
			});
		}

		let stripeEvent: Stripe.Event | null = null;
		let signedIn: StripeMode | null = null;
		let verifyError = '';
		for (const { secret, mode } of webhookSecrets) {
			try {
				// Stripe's static verifier: no key is touched until the event's own
				// mode is known (below).
				stripeEvent = Stripe.webhooks.constructEvent(body, sig, secret);
				signedIn = mode;
				verified = { id: stripeEvent.id, type: stripeEvent.type };
				break;
			} catch (err: any) {
				verifyError = err?.message ?? String(err);
			}
		}
		if (!stripeEvent) {
			console.error('Webhook signature verification failed:', verifyError);
			throw createError({
				statusCode: 400,
				message: `Webhook signature verification failed: ${verifyError}`,
			});
		}

		// The key follows the event's own mode, and only an endpoint of that mode
		// may sign it: a test secret never vouches for a live event.
		const eventMode = modeOfLivemode(stripeEvent.livemode);
		if (signedIn !== eventMode) {
			console.error(`Webhook ${stripeEvent.id}: a ${eventMode}-mode event signed by a ${signedIn}-mode endpoint`);
			throw createError({ statusCode: 400, message: 'Webhook signed by an endpoint of the other mode' });
		}
		stripe = getStripeForMode(eventMode);

		console.log('Stripe Webhook Event:', {
			type: stripeEvent.type,
			id: stripeEvent.id,
			timestamp: new Date().toISOString(),
		});

		// Initialize Directus client with admin access (webhooks have no user session)
		const directus = getTypedDirectus();

		// The event ledger (spec-pay-link §7.1, D-118): claimed before anything
		// else is read, so a second delivery of the same event id is a no-op.
		const claim = await claimEvent(directus, stripeEvent);
		if (claim.ledger && claim.outcome === 'duplicate') {
			console.log(`Duplicate ${stripeEvent.type} ${stripeEvent.id}: already handled`);
			return { received: true, duplicate: true };
		}
		if (claim.ledger && claim.outcome === 'in_flight') {
			// Another delivery is working on it; Stripe retries later.
			inFlight = true;
			throw createError({ statusCode: 409, message: 'This event is being handled by another delivery' });
		}
		ledgerClaim = claim;

		// Bank-feed events are the platform's own, on an account shared with other
		// products: they name no community, so they are routed before the resolver
		// and the account guard and found through the connection row
		// (spec-bank-feed-stripe §6).
		if (stripeEvent.type.startsWith(BANK_FEED_EVENT_PREFIX)) {
			const outcome = await handleBankFeedEvent(stripeEvent);
			await settleEvent(directus, claim, {
				status: outcome.status,
				...(outcome.status === 'ignored' ? { reason: outcome.reason } : {}),
				organization: outcome.organization ?? null,
			});
			return outcome.status === 'ignored' ? { received: true, ignored: outcome.reason } : { received: true };
		}

		// The community the event is about (§7.1 step 4): one read for the org.
		const community = await resolveEventCommunity(directus, stripeEvent);

		// The account guard (§7.2, D-120, D-121): a Connect event that names a
		// community must come from that community's account, and a dues payment
		// never arrives on the platform's own. Refused with 200, so Stripe stops
		// resending something we will never book.
		const metadataOfObject = (stripeEvent.data.object as { metadata?: Record<string, string> | null }).metadata ?? null;
		const accountRefused = accountRefusal({
			eventAccount: stripeEvent.account ?? null,
			via: community.via,
			orgId: community.orgId,
			orgAccount: community.orgAccount,
			duesObject: isDuesObject(stripeEvent.type, metadataOfObject),
		});
		if (accountRefused) {
			const details = { eventAccount: stripeEvent.account ?? null, orgId: community.orgId ?? community.namedOrgId, orgAccount: community.orgAccount };
			console.warn(`Refused ${stripeEvent.type} ${stripeEvent.id}: ${accountRefused} (event account ${details.eventAccount ?? 'none'}, community account ${details.orgAccount ?? 'none'})`);
			await settleEvent(directus, claim, { status: 'refused', reason: accountRefused, details, organization: community.orgId });
			if (accountRefused === 'account_mismatch' && details.eventAccount && details.orgId) {
				await openAutoSupportRequest({
					autoKey: `webhook_account:${details.eventAccount}:${details.orgId}`,
					category: 'bug',
					organizationId: community.orgId,
					subject: `Stripe event from the wrong account: ${community.orgName || details.orgId}`,
					body: `A Stripe event from account ${details.eventAccount} named ${community.orgName || details.orgId}, whose account is ${details.orgAccount ?? 'not set'}. It was not booked. (First seen: ${stripeEvent.type} ${stripeEvent.id}.)`,
				});
			}
			return { received: true, refused: accountRefused };
		}

		// Test mode per community (spec-payments-exact §7): an event whose mode
		// disagrees with its community's is refused, never booked. A test
		// payment never lands in a live community, nor a live one in a test
		// community. Acknowledged (200) so Stripe stops resending it.
		const refusal = eventModeRefusal(stripeEvent.livemode, community.mode);
		if (refusal) {
			console.warn(`Refused ${stripeEvent.type} ${stripeEvent.id}: ${refusal}`);
			await settleEvent(directus, claim, { status: 'refused', reason: 'mode_mismatch', organization: community.orgId });
			return { received: true, refused: 'mode_mismatch' };
		}

		// The Stripe account is Hue's and shared with Hue's other products
		// (core/shared/billing/stripe-app.ts). A PaymentIntent that isn't HOA
		// Connect's — another product's sale, or this app's own subscription
		// invoices (handled by the invoice/subscription events) — is acknowledged
		// and never booked as a community's payment. Charges and refunds need no
		// gate: they only ever touch transactions booked here.
		if (stripeEvent.type.startsWith('payment_intent.')) {
			const pi = stripeEvent.data.object as Stripe.PaymentIntent;
			if (!isHoaConnectObject(pi.metadata)) {
				console.log(`Ignoring ${stripeEvent.type} ${pi.id}: not an HOA Connect payment`);
				await settleEvent(directus, claim, { status: 'ignored', reason: 'not_hoaconnect' });
				return { received: true, ignored: 'not_hoaconnect' };
			}
		}
		settledOrg = community.orgId;

		// Handle different event types
		switch (stripeEvent.type) {
			case 'payment_intent.succeeded': {
				const paymentIntent = stripeEvent.data.object as Stripe.PaymentIntent;
				await saveMethodOfIntent(directus, stripe, paymentIntent, stripeEvent.account);
				await handlePaymentIntentSucceeded(directus, paymentIntent);
				// `charge.succeeded` often lands before this booking wrote the row,
				// and then finds nothing to fill: the charge's details (its id, the
				// card, Stripe's cost) are written here as well.
				await fillChargeOfIntent(directus, stripe, paymentIntent, stripeEvent.account);
				// A pay link's receipt, after the booking and the charge's details
				// (spec-pay-link §5.1). Behind the ledger: once per event.
				await sendPayLinkReceipt(directus, paymentIntent);
				break;
			}

			case 'payment_intent.processing': {
				const paymentIntent = stripeEvent.data.object as Stripe.PaymentIntent;
				await saveMethodOfIntent(directus, stripe, paymentIntent, stripeEvent.account);
				await handlePaymentIntentProcessing(directus, paymentIntent);
				await sendPayLinkOnItsWay(directus, paymentIntent);
				break;
			}

			case 'payment_intent.requires_action': {
				const paymentIntent = stripeEvent.data.object as Stripe.PaymentIntent;
				const next = paymentIntent.next_action;
				// A bank entered by hand waits for its microdeposits (§3.6); any other action is the sheet's.
				if (next?.type === 'verify_with_microdeposits') {
					await notifyVerifyBank(directus, {
						organizationId: paymentIntent.metadata?.organization_id || null,
						memberId: paymentIntent.metadata?.paid_by_member_id || paymentIntent.metadata?.member_id || null,
						url: next.verify_with_microdeposits?.hosted_verification_url,
						...(paymentIntent.livemode === false ? { testMode: true } : {}),
					});
				}
				break;
			}

			case 'payment_intent.payment_failed': {
				const paymentIntent = stripeEvent.data.object as Stripe.PaymentIntent;
				await handlePaymentIntentFailed(directus, paymentIntent);
				await countPayLinkCardFailure(directus, paymentIntent);
				break;
			}

			case 'payment_intent.canceled': {
				const paymentIntent = stripeEvent.data.object as Stripe.PaymentIntent;
				await handlePaymentIntentCanceled(directus, paymentIntent);
				break;
			}

			case 'charge.succeeded': {
				const charge = stripeEvent.data.object as Stripe.Charge;
				await handleChargeSucceeded(directus, charge, stripe, stripeEvent.account);
				break;
			}

			case 'charge.refunded': {
				const charge = stripeEvent.data.object as Stripe.Charge;
				await handleChargeRefunded(directus, charge, stripe, stripeEvent.account);
				break;
			}

			// A refund that failed after it was booked (a bank refund Stripe could
			// not send, spec-payments-desk §6.4): booked back, the treasurer told.
			case 'refund.failed':
			case 'refund.updated':
			case 'charge.refund.updated': {
				const refund = stripeEvent.data.object as Stripe.Refund;
				if (refund.status === 'failed') await handleRefundFailed(directus, refund);
				break;
			}

			case 'charge.failed': {
				const charge = stripeEvent.data.object as Stripe.Charge;
				await handleChargeFailed(directus, charge);
				break;
			}

			case 'charge.dispute.created':
			case 'charge.dispute.closed': {
				const dispute = stripeEvent.data.object as Stripe.Dispute;
				await handleDispute(directus, dispute, stripeEvent.type);
				break;
			}

			case 'customer.subscription.created':
			case 'customer.subscription.updated':
			case 'customer.subscription.deleted': {
				const subscription = stripeEvent.data.object as Stripe.Subscription;
				await handleSubscriptionEvent(directus, stripe, subscription, stripeEvent.type);
				break;
			}

			case 'invoice.paid':
			case 'invoice.payment_failed': {
				const invoice = stripeEvent.data.object as Stripe.Invoice;
				await handleInvoiceEvent(directus, invoice, stripeEvent.type);
				break;
			}

			// --- Stripe Connect events ---
			case 'account.updated': {
				const account = stripeEvent.data.object as Stripe.Account;
				await handleConnectAccountUpdated(directus, account, stripe);
				break;
			}

			// The bank accounts on a community's Connect account (spec-fund-routing
			// §5, 6.2a): `payout_accounts` follows Stripe's status, last 4, bank
			// name and default; a deleted one is marked removed.
			case 'account.external_account.created':
			case 'account.external_account.updated':
			case 'account.external_account.deleted': {
				await handleExternalAccountEvent(directus, stripeEvent.data.object as any, stripeEvent.type, community.orgId, stripeEvent.livemode);
				break;
			}

			// Payouts to a community's bank (spec-payments-desk §7.2): stored by
			// id; an automatic one is itemised once paid and reconciled (4.5a),
			// which Stripe can signal after payout.paid with reconciliation_completed.
			case 'payout.created':
			case 'payout.updated':
			case 'payout.paid':
			case 'payout.failed':
			case 'payout.canceled':
			case 'payout.reconciliation_completed': {
				const payout = stripeEvent.data.object as Stripe.Payout;
				await handleConnectPayoutEvent(directus, stripe, payout, stripeEvent.type, stripeEvent.account);
				break;
			}

			default:
				console.log(`Unhandled event type: ${stripeEvent.type}`);
		}

		// Whatever this event changed (refund, return, dispute, payout, fee fill-in) reaches the books now; a failure is logged and the next post catches up.
		await postLedgerSafely(settledOrg);
		// Finish (§7.1 step 9). A failed write here is logged and swallowed:
		// a redelivery would run the handler again, which its guards make safe.
		await settleEvent(directus, ledgerClaim, { status: 'done', organization: settledOrg });
		return { received: true };
	} catch (error: any) {
		// Another delivery holds the claim: not a failure, and nothing to mark.
		if (inFlight) throw error;

		console.error('Webhook Error:', {
			message: error.message,
			stack: error.stack,
			timestamp: new Date().toISOString(),
		});

		// The ledger row says `failed`, so Stripe's retry takes it over (§7.1).
		if (ledgerClaim.ledger) {
			await settleEvent(getTypedDirectus(), ledgerClaim, { status: 'failed', reason: error?.message ?? error, organization: settledOrg });
		}

		// A verified event we failed to handle: HOA Connect's support inbox gets
		// one entry per event (Stripe retries it under the same id). Bad signatures
		// and missing bodies are strangers' requests, not failures, and get none.
		if (verified) {
			await openAutoSupportRequest({
				autoKey: `webhook_error:${verified.id}`,
				category: 'bug',
				subject: `Stripe webhook failed: ${verified.type}`,
				body: `Handling Stripe event ${verified.id} (${verified.type}) threw: ${String(error?.message ?? error).slice(0, 500)}. Stripe will retry it.`,
			});
		}

		throw error;
	}
});

// Handler functions
async function handlePaymentIntentSucceeded(directus: ReturnType<typeof getTypedDirectus>, paymentIntent: Stripe.PaymentIntent) {
	console.log('Payment Intent Succeeded:', paymentIntent.id);

	const metadata = paymentIntent.metadata || {};

	// AI credit-pack top-up — credit the org wallet (idempotent on the PI id) and
	// stop; this is platform revenue, not a resident dues transaction.
	if (metadata.kind === 'ai_credits') {
		try {
			const orgId = metadata.org_id;
			const credits = Number(metadata.credits || 0);
			if (orgId && credits > 0) {
				const res = await creditWallet({
					orgId,
					kind: 'purchase',
					credits,
					stripeId: paymentIntent.id,
				});
				console.log(
					res.credited
						? `Credited ${credits} AI credits to org ${orgId} (balance ${res.balanceCredits})`
						: `AI credit purchase ${paymentIntent.id} already applied — skipped`,
				);
			}
		} catch (err) {
			console.error('Error crediting AI wallet:', err);
		}
		return;
	}

	const organizationId = metadata.organization_id;
	const memberId = metadata.member_id;
	// Set when an owner's representative paid the owner's charge: it books to the owner.
	const paidByMemberId = metadata.paid_by_member_id || undefined;
	// One payment can cover several charges: the pay sheet (pay-quote.ts) and the
	// autopay worker both write metadata.charge_ids (comma-separated; past
	// Stripe's 500-character cap it runs on in charge_ids_2…). The single
	// payment_request_id path stays for the older one-charge checkout.
	const chargeIds = chargeIdsFromMetadata(metadata);
	const paymentRequestId = metadata.payment_request_id || chargeIds[0] || undefined;
	// The owner's processing fee rides on top of the dues in the same charge: it
	// is never allocated (a card payment must not leave a credit line).
	const fee = splitIntentFee(paymentIntent.amount, metadata);

	// Create payment transaction record
	try {
		// Idempotency: Stripe retries webhooks (and can deliver the same event
		// more than once). The PaymentIntent id is the natural key — if we've
		// already booked a succeeded transaction for it, stop. Without this the
		// retry both duplicates the ledger row and double-credits the linked
		// payment request's amount_paid.
		// A bank payment wrote a `pending` row at `processing` (spec-payments-exact
		// §3): that same row is flipped and booked below, so the guard looks for
		// it too. So is a `failed` row that never booked anything: a declined
		// card, or a bank payment that failed while clearing, then paid again on
		// the same intent (one intent per sheet, 1.3). Its UNIQUE intent id
		// would refuse a new row and the payment would go unbooked (review 1.9).
		const existing = (await directus.request(
			readItems('payment_transactions', {
				filter: {
					stripe_payment_intent_id: { _eq: paymentIntent.id },
					status: { _in: ['succeeded', 'pending', 'failed'] },
				},
				fields: BACKFILL_TX_FIELDS as any,
				limit: 1,
			})
		)) as any[];
		const head = existing?.[0];
		if (head?.status === 'failed' && isAllocationBooking(head.metadata)) {
			// A payment booked, then returned by the bank: an old success redelivered.
			console.log(`Payment intent ${paymentIntent.id} was returned — not booked again`);
			return;
		}
		const pendingRow = head?.status === 'pending' || head?.status === 'failed' ? head : null;
		if (existing?.length && !pendingRow) {
			// A resend after a delivery that wrote the transaction and then failed
			// to book its allocations (that delivery threw, so Stripe resent):
			// finish the booking, then write what that delivery never reached
			// (review findings 6 and 8). A complete booking is a plain duplicate.
			const prior = existing[0];
			const priorOrg = typeof prior.organization === 'string' ? prior.organization : prior.organization?.id;
			// Pay ahead (spec-payments-owner §2.9.2): the months the first delivery
			// made are found by their keys (or made, if it stopped before them).
			// A booking already complete posts nothing again (a month canceled since stays canceled).
			const aheadIds = priorOrg && payAheadFromMetadata(paymentIntent.metadata) && !(await hasAllocations(directus, priorOrg, String(prior.id)))
				? await postPayAheadOrThrow(directus, priorOrg, memberId || null, paymentIntent)
				: [];
			const resendIds = [...(chargeIds.length ? chargeIds : paymentRequestId ? [paymentRequestId] : []), ...aheadIds];
			// The first delivery stopped before writing these months onto the row.
			if (aheadIds.length) {
				try {
					await directus.request(updateItem('payment_transactions', String(prior.id), {
						metadata: withChargeIds({ ...bookedMetadata(paymentIntent.metadata), [ALLOCATION_MARK]: '1' }, aheadIds) as unknown as PaymentTransaction['metadata'],
					}));
				} catch (err) {
					throw new AllocationFailed(err);
				}
			}
			const done = priorOrg
				? await completeBooking(directus, {
						orgId: priorOrg,
						transactionId: String(prior.id),
						tx: prior,
						// As the first delivery would have booked it (D-60): the dues part, by planPayment.
						amountCents: fee.allocCents,
						online: await readOnlineBooking(directus, priorOrg, memberId || null, resendIds),
						...(aheadIds.length ? { chargeIds: resendIds } : {}),
					})
				: null;
			if (done?.mode !== 'booked' || done.replayed) {
				console.log(`Payment intent ${paymentIntent.id} already recorded — skipping duplicate`);
				return;
			}
			for (const id of done.paidChargeIds) await closeWaiversOfPaidCharge(priorOrg, id);
			console.log(`Payment intent ${paymentIntent.id}: finished a booking an earlier delivery left part way`);
			await recordPaymentInLedger(directus, {
				organizationId: priorOrg,
				memberId: memberId || null,
				paidByMemberId,
				transactionId: String(prior.id),
				amount: paymentIntent.amount / 100,
				currency: paymentIntent.currency,
				description: paymentIntent.description || null,
				method: paymentIntent.payment_method_types?.[0] ?? null,
				reference: paymentIntent.id,
				source: 'stripe',
				lines: done.lines,
				creditCents: done.creditCents,
				feeCents: fee.convenienceFeeCents,
			});
			await notifyPaymentReceived(directus, {
				lines: done.lines,
				transactionId: String(prior.id),
				organizationId: priorOrg,
				memberId: memberId || null,
				paidByMemberId,
				amount: paymentIntent.amount / 100,
				currency: paymentIntent.currency,
				label: paymentIntent.description || null,
				...(fee.convenienceFeeCents > 0 ? { feeCents: fee.convenienceFeeCents } : {}),
				...(paymentIntent.livemode === false ? { testMode: true } : {}),
				// A link's receipt goes to the address on file: no second email (D-116).
				...(isPayLinkPayment(paymentIntent.metadata) ? { skipEmail: true } : {}),
			});
			return;
		}

		// Pay ahead (spec-payments-owner §2.9.2): the months post now, as the
		// payment books, and are paid by it with the ticked charges. Posted
		// before the row is written so its `charge_ids` names them: the payment
		// history, a charge's page and receipts find the payment by those ids.
		// Posting is safe to repeat (each month's dedupe key).
		const aheadIds = organizationId ? await postPayAheadOrThrow(directus, organizationId, memberId || null, paymentIntent) : [];

		const transactionData = {
			status: 'succeeded' as const,
			organization: organizationId || null,
			member: memberId || null,
			unit: metadata.unit_id || null,
			payment_request: paymentRequestId || null,
			amount: paymentIntent.amount / 100, // Convert cents to dollars
			currency: paymentIntent.currency,
			description: paymentIntent.description || '',
			stripe_payment_intent_id: paymentIntent.id,
			stripe_customer_id: (paymentIntent.customer as string) || null,
			receipt_email: paymentIntent.receipt_email,
			// The gross stays in `amount`; the fee is its own field. `processing_fee` is retired.
			convenience_fee: fee.convenienceFeeCents / 100,
			absorbed_fee: fee.absorbedFeeCents / 100,
			platform_fee: (paymentIntent.application_fee_amount ?? 0) / 100,
			// Test rows stay out of platform revenue (spec §7).
			livemode: paymentIntent.livemode === true,
			// Marked as booked through allocations: a resend after a failed
			// allocation finishes the booking (completeBooking).
			metadata: withChargeIds({ ...bookedMetadata(paymentIntent.metadata), [ALLOCATION_MARK]: '1' }, aheadIds) as unknown as PaymentTransaction['metadata'],
		};

		// stripe_payment_intent_id is UNIQUE on the instance: a second delivery
		// racing past the check above is refused here, and that is a replay.
		let transaction: { id?: string };
		if (pendingRow) {
			// The bank payment cleared: the same row becomes the payment (its
			// `pending_since` stays as the record of when it went out). Booked
			// now, not at processing (decision D-D). A resend after this write
			// finds it succeeded and marked, and completeBooking finishes.
			try {
				await directus.request(updateItem('payment_transactions', pendingRow.id, transactionData));
			} catch (err) {
				// Answer with an error so Stripe resends: a row left pending would
				// never be booked.
				throw new AllocationFailed(err);
			}
			transaction = { id: String(pendingRow.id) };
			console.log(`Payment intent ${paymentIntent.id}: the pending payment cleared`);
		} else {
			try {
				transaction = (await directus.request(createItem('payment_transactions', transactionData))) as { id?: string };
			} catch (err) {
				if (!isRecordNotUnique(err)) throw err;
				console.log(`Payment intent ${paymentIntent.id} recorded by a concurrent delivery — skipping duplicate`);
				return;
			}
		}

		// Split it across the charges (this org's only) through allocate.ts and
		// keep the split as payment_allocations rows: oldest due first, each
		// charge at most what it owes, the rest the member's credit in
		// Operating (docs/spec-funds.md §5). The duplicate guard above makes
		// this once per PaymentIntent.
		const named = [...(chargeIds.length ? chargeIds : paymentRequestId ? [paymentRequestId] : []), ...aheadIds];
		const booked = organizationId && transaction?.id
			? await allocatePaymentOrThrow(directus, {
					orgId: organizationId,
					transactionId: transaction.id,
					memberId: memberId || null,
					date: allocationDate(paymentIntent.created ? paymentIntent.created * 1000 : null),
					amountCents: fee.allocCents,
					chargeIds: named,
					// An online payment is split as its quote was (D-60): planPayment
					// over the member's open charges after held credit, read now. If
					// the account changed since the quote, these facts are the truth.
					online: await readOnlineBookingOrThrow(directus, organizationId, memberId || null, named),
					// The pending row was flipped by an update, which a racing
					// delivery passes too: the allocation rows are the guard.
					...(pendingRow ? { concurrentBooking: true } : {}),
				})
			: null;

		console.log('Payment transaction created successfully');

		// A resend finished this booking a moment ago and wrote the ledger entry.
		if (booked?.replayed) return;

		// The Community Ledger's copy — board-only, because it names one
		// household. Written here rather than by the payments UI because this is
		// where a payment actually lands, and the duplicate guard above already
		// makes it exactly-once across Stripe's retries.
		await recordPaymentInLedger(directus, {
			organizationId: organizationId || null,
			memberId: memberId || null,
			paidByMemberId,
			transactionId: transaction?.id ?? null,
			amount: paymentIntent.amount / 100,
			currency: paymentIntent.currency,
			description: paymentIntent.description || null,
			method: paymentIntent.payment_method_types?.[0] ?? null,
			reference: paymentIntent.id,
			source: 'stripe',
			lines: booked?.lines ?? null,
			creditCents: booked?.creditCents ?? 0,
			feeCents: fee.convenienceFeeCents,
		});

		// The member's receipt: bell + push. Never throws (see payment-notify.ts).
		await notifyPaymentReceived(directus, {
			lines: booked?.lines ?? null,
			transactionId: transaction?.id ?? null,
			organizationId: organizationId || null,
			memberId: memberId || null,
			paidByMemberId,
			amount: paymentIntent.amount / 100,
			currency: paymentIntent.currency,
			label: paymentIntent.description || null,
			...(fee.convenienceFeeCents > 0 ? { feeCents: fee.convenienceFeeCents } : {}),
			...(paymentIntent.livemode === false ? { testMode: true } : {}),
			...(isPayLinkPayment(paymentIntent.metadata) ? { skipEmail: true } : {}),
		});
	} catch (err) {
		console.error('Error creating payment transaction:', err);
		// The transaction is written but its allocations are not: answer with
		// an error so Stripe resends, and the resend finishes the booking
		// (review finding 8). Other errors stay logged, as before.
		if (err instanceof AllocationFailed) throw err.inner;
	}
}

/**
 * A bank (ACH) payment went out and is clearing (spec-payments-exact §3,
 * decision D-D): the transaction is written `pending` with `pending_since`,
 * and nothing is allocated. The charges it names read "On its way"
 * (`my-charges`), and autopay and late fees leave them alone
 * (pending-payments.ts). `succeeded` flips this same row and books it;
 * `payment_failed` marks it failed. Idempotent on the intent id (UNIQUE on
 * the instance): a replay, or a `processing` that arrives after the outcome,
 * finds the row and writes nothing.
 */
async function handlePaymentIntentProcessing(directus: ReturnType<typeof getTypedDirectus>, paymentIntent: Stripe.PaymentIntent) {
	console.log('Payment Intent Processing:', paymentIntent.id);
	const metadata = paymentIntent.metadata || {};
	if (metadata.kind === 'ai_credits') return;

	const prior = await transactionOfIntent(directus, paymentIntent.id, ['id', 'status', 'pending_since', 'stripe_charge_id', 'metadata']);
	// A new attempt on the same intent after a decline (the row never cleared)
	// or after a bank failure on another charge goes back to pending; an old
	// `processing` redelivered after its own outcome changes nothing.
	const latestCharge = idOf(paymentIntent.latest_charge);
	const retry =
		prior?.status === 'failed' &&
		!isAllocationBooking(prior.metadata) &&
		(prior.pending_since == null || (latestCharge != null && latestCharge !== prior.stripe_charge_id));
	if (prior && !retry) {
		console.log(`Payment intent ${paymentIntent.id} already recorded (${prior.status}) — skipping`);
		return;
	}
	const chargeIds = chargeIdsFromMetadata(metadata);
	const fee = splitIntentFee(paymentIntent.amount, metadata);
	try {
		const pendingData = {
			status: 'pending' as const,
			organization: metadata.organization_id || null,
			member: metadata.member_id || null,
			unit: metadata.unit_id || null,
			payment_request: metadata.payment_request_id || chargeIds[0] || null,
			amount: paymentIntent.amount / 100,
			currency: paymentIntent.currency,
			description: paymentIntent.description || '',
			stripe_payment_intent_id: paymentIntent.id,
			stripe_customer_id: (paymentIntent.customer as string) || null,
			receipt_email: paymentIntent.receipt_email,
			convenience_fee: fee.convenienceFeeCents / 100,
			absorbed_fee: fee.absorbedFeeCents / 100,
			platform_fee: (paymentIntent.application_fee_amount ?? 0) / 100,
			pending_since: new Date().toISOString(),
			livemode: paymentIntent.livemode === true,
			// The intent's one type (paymentintent.post.ts sets one): the pack and the
			// receipt say "online bank" while it clears, not "online card" (4.6).
			stripe_payment_method: (paymentIntent.payment_method_types?.length === 1 ? paymentIntent.payment_method_types[0] : null) as PaymentTransaction['stripe_payment_method'],
			// No allocation mark: nothing is booked until it clears.
			metadata: bookedMetadata(paymentIntent.metadata) as unknown as PaymentTransaction['metadata'],
			...(retry ? { stripe_charge_id: latestCharge } : {}),
		};
		if (retry) await directus.request(updateItem('payment_transactions', prior.id, pendingData));
		else await directus.request(createItem('payment_transactions', pendingData));
		// Once per event: a redelivery finds the row above and stops there.
		await notifyPaymentOnItsWay(directus, {
			organizationId: pendingData.organization,
			memberId: pendingData.member,
			paidByMemberId: metadata.paid_by_member_id || undefined,
			amount: pendingData.amount,
			currency: paymentIntent.currency,
			...(paymentIntent.livemode === false ? { testMode: true } : {}),
		});
	} catch (err) {
		if (isRecordNotUnique(err)) {
			console.log(`Payment intent ${paymentIntent.id} recorded by a concurrent delivery — skipping duplicate`);
			return;
		}
		// Rethrown: Stripe resends, and the charges must read "On its way".
		throw err;
	}
}

async function handlePaymentIntentFailed(directus: ReturnType<typeof getTypedDirectus>, paymentIntent: Stripe.PaymentIntent) {
	console.log('Payment Intent Failed:', paymentIntent.id);

	const metadata = paymentIntent.metadata || {};
	const organizationId = metadata.organization_id;
	const memberId = metadata.member_id;
	const paymentRequestId = metadata.payment_request_id;

	// A bank payment that failed while it cleared: the pending row is failed,
	// the owner and treasurer told, the returned-payment fee posted (§3). A
	// row already failed (a replay) or settled is left alone.
	const prior = await transactionOfIntent(directus, paymentIntent.id, returnTxFields());
	if (prior) {
		if (prior.status === 'pending') await returnPayment(directus, prior, { afterSuccess: false, reason: paymentIntent.last_payment_error?.decline_code ?? paymentIntent.last_payment_error?.code });
		else console.log(`Payment intent ${paymentIntent.id} is already ${prior.status} — nothing to fail`);
		return;
	}

	// A card that was declined at the sheet: recorded, nobody told (the owner
	// saw it happen), no fee.
	try {
		await directus.request(
			createItem('payment_transactions', {
				status: 'failed' as const,
				organization: organizationId || null,
				member: memberId || null,
				unit: metadata.unit_id || null,
				payment_request: paymentRequestId || null,
				amount: paymentIntent.amount / 100,
				currency: paymentIntent.currency,
				stripe_payment_intent_id: paymentIntent.id,
				livemode: paymentIntent.livemode === true,
				metadata: bookedMetadata(paymentIntent.metadata) as unknown as PaymentTransaction['metadata'],
			})
		);
	} catch (err) {
		console.error('Error creating failed transaction record:', err);
	}
}

/**
 * `charge.failed`: a bank payment that failed while it cleared (the row is
 * pending), or one the bank returned after it landed (the row is succeeded:
 * an ACH return). Both are a returned payment (§3). With no row, the
 * intent's own `payment_failed` records it.
 */
async function handleChargeFailed(directus: ReturnType<typeof getTypedDirectus>, charge: Stripe.Charge) {
	console.log('Charge Failed:', charge.id);
	const paymentIntentId = idOf(charge.payment_intent);
	if (!paymentIntentId) return;
	const prior = await transactionOfIntent(directus, paymentIntentId, returnTxFields());
	if (!prior) {
		console.log(`Charge ${charge.id} failed with no transaction — payment_intent.payment_failed records it`);
		return;
	}
	if (prior.status === 'pending') await returnPayment(directus, prior, { afterSuccess: false, chargeId: charge.id, reason: charge.failure_code });
	else if (prior.status === 'succeeded') await returnPayment(directus, prior, { afterSuccess: true, chargeId: charge.id, reason: charge.failure_code });
	else console.log(`Charge ${charge.id}: transaction already ${prior.status} — nothing to do`);
}

/** What a returned payment or a dispute reads of its transaction. */
const returnTxFields = () => [
	'id', 'status', 'organization', 'member', 'amount', 'net_amount', 'currency', 'description', 'metadata',
	'stripe_payment_intent_id', 'stripe_charge_id', 'stripe_payment_method', 'livemode', 'convenience_fee', 'disputed', 'unit',
];

/**
 * An ACH return after the payment succeeded reaches us as a dispute: "If this
 * happens, Stripe creates a dispute with a reason of" one of these
 * (https://docs.stripe.com/payments/ach-direct-debit, Transaction failures,
 * read 2026-12-11). The money is already gone; it is booked as a returned
 * payment, not an open dispute.
 */
const ACH_RETURN_DISPUTE_REASONS = new Set(['insufficient_funds', 'incorrect_account_details', 'bank_cannot_process']);
export function isAchReturnDispute(dispute: Pick<Stripe.Dispute, 'reason'> & { payment_method_details?: { type?: string } | null }, tx: { stripe_payment_method?: string | null; metadata?: unknown } | null): boolean {
	if (!ACH_RETURN_DISPUTE_REASONS.has(String(dispute.reason))) return false;
	const type = dispute.payment_method_details?.type ?? tx?.stripe_payment_method ?? null;
	return type === 'us_bank_account';
}

const idOf = (v: unknown): string | null =>
	v == null ? null : typeof v === 'string' ? v : typeof v === 'object' && (v as { id?: unknown }).id != null ? String((v as { id: unknown }).id) : null;

async function transactionOfIntent(directus: ReturnType<typeof getTypedDirectus>, paymentIntentId: string, fields: string[]): Promise<any | null> {
	const rows = (await directus.request(
		readItems('payment_transactions', {
			filter: { stripe_payment_intent_id: { _eq: paymentIntentId } },
			fields: fields as any,
			limit: 1,
		})
	)) as any[];
	return rows?.[0] ?? null;
}

/** A dispute's transaction: by its payment intent, else by its charge. */
async function transactionOfDispute(directus: ReturnType<typeof getTypedDirectus>, dispute: Stripe.Dispute, fields: string[]): Promise<any | null> {
	const piId = idOf(dispute.payment_intent);
	if (piId) {
		const tx = await transactionOfIntent(directus, piId, fields);
		if (tx) return tx;
	}
	const chargeId = idOf(dispute.charge);
	if (!chargeId) return null;
	const rows = (await directus.request(
		readItems('payment_transactions', { filter: { stripe_charge_id: { _eq: chargeId } }, fields: fields as any, limit: 1 })
	)) as any[];
	return rows?.[0] ?? null;
}

/**
 * Take back what a payment booked (spec-payments-exact §3): its allocations as
 * `refund` rows under `refundRef` (keyed by payment_allocations.dedupe_key, so a
 * resend writes none twice), the owner's processing fee last. A pending row
 * booked nothing (D-D) and reverses nothing. Returns the dollars taken back and
 * the fee part of them, or null when another delivery is doing it.
 */
async function takeBack(
	directus: ReturnType<typeof getTypedDirectus>,
	tx: any,
	input: { takeCents: number; refundRef: string }
): Promise<{ amountCents: number; feeCents: number } | null> {
	const orgId = idOf(tx.organization);
	const grossCents = Math.round((Number(tx.amount) || 0) * 100);
	const feeCents = Math.round((Number(tx.convenience_fee) || 0) * 100);
	const netCents = tx.net_amount != null ? Math.round(Number(tx.net_amount) * 100) : grossCents;
	const takeCents = Math.max(0, Math.min(input.takeCents, netCents));
	const before = grossCents - netCents;
	const split = splitRefundForFee({ grossCents, feeCents, refundedBeforeCents: before, refundedAfterCents: before + takeCents });
	const feeBefore = splitRefundForFee({ grossCents, feeCents, refundedBeforeCents: 0, refundedAfterCents: before }).feeToDateCents;
	if (orgId && split.allocDeltaCents > 0) {
		const { paidChargeIds, concurrent } = await reverseTransaction(directus, {
			orgId,
			transactionId: String(tx.id),
			memberId: idOf(tx.member),
			date: allocationDate(),
			refundCents: split.allocDeltaCents,
			refundRef: input.refundRef,
		});
		for (const id of paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);
		if (concurrent) return null;
	}
	return { amountCents: takeCents, feeCents: split.feeToDateCents - feeBefore };
}

async function responsibleUnitOf(directus: ReturnType<typeof getTypedDirectus>, memberId: string, day: string): Promise<string | null> {
	const links = (await directus.request(
		readItems('hoa_member_units', {
			filter: { member_id: { _eq: memberId } },
			fields: ['member_id', 'unit_id', 'start_date', 'end_date', 'is_primary_unit', 'member_type', 'status'] as any,
			limit: -1,
		})
	)) as UnitLink[];
	return responsibleUnit(links ?? [], memberId, day);
}

/**
 * The returned-payment fee (§10 item 6, Q6): when the community set
 * `returned_payment_fee`, one waivable Operating charge "Returned payment
 * fee" on the owner, once per payment. Found again by its source (the
 * transaction) on a resend; `dedupe_key` refuses a racing one.
 */
async function postReturnedPaymentFee(directus: ReturnType<typeof getTypedDirectus>, tx: any): Promise<number> {
	const orgId = idOf(tx.organization);
	const memberId = idOf(tx.member);
	if (!orgId || !memberId) return 0;
	const [org] = (await directus.request(
		readItems('hoa_organizations', { filter: { id: { _eq: orgId } }, fields: ['returned_payment_fee'] as any, limit: 1 })
	)) as Array<{ returned_payment_fee?: number | string | null }>;
	const amount = Math.round((Number(org?.returned_payment_fee) || 0) * 100) / 100;
	if (!(amount > 0)) return 0;
	const prior = (await directus.request(
		readItems('payment_requests', {
			filter: { organization: { _eq: orgId }, source_id: { _eq: String(tx.id) }, request_type: { _eq: 'other' } },
			fields: ['id', 'amount'],
			limit: 1,
		})
	)) as Array<{ id: string; amount?: number | string | null }>;
	if (prior?.length) return Number(prior[0]!.amount) || amount;
	const today = new Date().toISOString().slice(0, 10);
	// The fee sits on the home the payment was for, else the one the household answers for.
	const unit = idOf(tx.unit) ?? (await responsibleUnitOf(directus, memberId, today));
	try {
		await directus.request(
			createItem('payment_requests', {
				status: 'active',
				organization: orgId,
				member: memberId,
				unit,
				request_type: 'other',
				title: 'Returned payment fee',
				description: 'Your bank returned a payment. The board can waive this fee.',
				amount,
				amount_paid: 0,
				amount_remaining: amount,
				due_date: today,
				source: 'manual',
				source_id: String(tx.id),
				fund: await operatingFundId(orgId, directus as any),
				...(fundsDedupeKeysOn() ? { dedupe_key: `returned_fee:${tx.stripe_payment_intent_id ?? tx.id}` } : {}),
			} as any)
		);
	} catch (err) {
		if (!isRecordNotUnique(err)) throw err;
		console.log(`Returned-payment fee for ${tx.stripe_payment_intent_id} posted by a concurrent delivery`);
	}
	return amount;
}

/**
 * A bank payment that failed while clearing, or came back after it landed
 * (spec-payments-exact §3): reverse what it booked (`fail:<pi>`), post the
 * returned-payment fee, mark it failed, then tell the owner and treasurer.
 * The status write is the guard and comes after the money: a run that stops
 * before it is finished by Stripe's resend, which reuses the rows and the fee.
 */
async function returnPayment(
	directus: ReturnType<typeof getTypedDirectus>,
	tx: any,
	opts: { afterSuccess: boolean; chargeId?: string; reason?: string | null }
): Promise<void> {
	const pi = String(tx.stripe_payment_intent_id ?? tx.id);
	const back = opts.afterSuccess ? await takeBack(directus, tx, { takeCents: Number.MAX_SAFE_INTEGER, refundRef: `fail:${pi}` }) : { amountCents: 0, feeCents: 0 };
	if (!back) {
		console.log(`Returned payment ${pi} is being reversed by a concurrent delivery — skipping duplicate`);
		return;
	}
	const feeAmount = await postReturnedPaymentFee(directus, tx);
	await directus.request(
		updateItem('payment_transactions', tx.id, {
			status: 'failed',
			...(opts.afterSuccess ? { net_amount: 0 } : {}),
			...(opts.chargeId ? { stripe_charge_id: opts.chargeId } : {}),
		} as any)
	);
	const orgId = idOf(tx.organization);
	const memberId = idOf(tx.member);
	const md = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, string>;
	if (opts.afterSuccess && back.amountCents > 0) {
		await recordRefundInLedger(directus, {
			organizationId: orgId,
			memberId,
			transactionId: String(tx.id),
			amount: back.amountCents / 100,
			currency: tx.currency ?? null,
			description: tx.description || null,
			reference: pi,
			fullyRefunded: true,
			feeCents: back.feeCents,
			actorName: 'Returned bank payment',
		});
	}
	await notifyPaymentReturned(directus, {
		organizationId: orgId,
		memberId,
		...(md.paid_by_member_id ? { paidByMemberId: md.paid_by_member_id } : {}),
		amount: Number(tx.amount) || 0,
		currency: tx.currency ?? null,
		label: tx.description || null,
		afterSuccess: opts.afterSuccess,
		feeAmount,
		reason: opts.reason ?? null,
		chargeIds: chargeIdsFromMetadata(md),
		...(tx.livemode === false ? { testMode: true } : {}),
	});
}

/**
 * Disputes (spec-payments-exact §3). `created`: `disputed = 'open'` and the
 * board is told; the books don't move (Stripe holds the money, shown, not
 * booked). `closed`: won (or closed in the association's favor) → `won`; lost
 * → taken back like a refund for the disputed amount (`dispute:<id>`), then
 * `lost`. The `disputed` value is the guard: a replay finds it written.
 */
async function handleDispute(directus: ReturnType<typeof getTypedDirectus>, dispute: Stripe.Dispute, type: string) {
	console.log('Dispute:', type, dispute.id, dispute.status);
	const tx = await transactionOfDispute(directus, dispute, returnTxFields());
	if (!tx) {
		console.log(`Dispute ${dispute.id}: no transaction for this payment — nothing to do`);
		return;
	}
	const orgId = idOf(tx.organization);
	const memberId = idOf(tx.member);
	const testMode = tx.livemode === false ? { testMode: true } : {};
	const amount = (dispute.amount ?? 0) / 100;
	const current = tx.disputed ?? 'none';

	if (isAchReturnDispute(dispute as any, tx)) {
		// Booked once, on whichever event comes first; `disputed = 'lost'` is
		// the guard, written after the money (returnPayment's own guard is the
		// status).
		if (current === 'lost') {
			console.log(`ACH return ${dispute.id} already booked — skipping`);
			return;
		}
		if (tx.status === 'succeeded') await returnPayment(directus, tx, { afterSuccess: true, reason: dispute.reason });
		else console.log(`ACH return ${dispute.id}: transaction already ${tx.status}`);
		await directus.request(updateItem('payment_transactions', tx.id, { disputed: 'lost' } as any));
		return;
	}

	if (type === 'charge.dispute.created') {
		if (current !== 'none') {
			console.log(`Dispute ${dispute.id} already recorded (${current}) — skipping`);
			return;
		}
		await directus.request(updateItem('payment_transactions', tx.id, { disputed: 'open' } as any));
		await notifyPaymentDisputed(directus, { organizationId: orgId, memberId, amount, currency: dispute.currency ?? tx.currency, stage: 'open', ...testMode });
		return;
	}

	const outcome: 'won' | 'lost' = dispute.status === 'lost' ? 'lost' : 'won';
	if (current === outcome) {
		console.log(`Dispute ${dispute.id} already closed (${outcome}) — skipping`);
		return;
	}
	if (outcome === 'won') {
		await directus.request(updateItem('payment_transactions', tx.id, { disputed: 'won' } as any));
		await notifyPaymentDisputed(directus, { organizationId: orgId, memberId, amount, currency: dispute.currency ?? tx.currency, stage: 'won', ...testMode });
		return;
	}

	// Lost: the disputed amount leaves the books like a refund, before the guard is written.
	const back = await takeBack(directus, tx, { takeCents: dispute.amount ?? 0, refundRef: `dispute:${dispute.id}` });
	if (!back) {
		console.log(`Dispute ${dispute.id} is being reversed by a concurrent delivery — skipping duplicate`);
		return;
	}
	const grossCents = Math.round((Number(tx.amount) || 0) * 100);
	const netBefore = tx.net_amount != null ? Math.round(Number(tx.net_amount) * 100) : grossCents;
	const netAfter = Math.max(0, netBefore - back.amountCents);
	await directus.request(
		updateItem('payment_transactions', tx.id, {
			disputed: 'lost',
			net_amount: netAfter / 100,
			...(netAfter === 0 ? { status: 'refunded' } : {}),
		} as any)
	);
	if (back.amountCents > 0) {
		await recordRefundInLedger(directus, {
			organizationId: orgId,
			memberId,
			transactionId: String(tx.id),
			amount: back.amountCents / 100,
			currency: tx.currency ?? null,
			description: tx.description || null,
			reference: String(tx.stripe_payment_intent_id ?? dispute.id),
			fullyRefunded: netAfter === 0,
			feeCents: back.feeCents,
			actorName: 'Lost dispute',
		});
	}
	await notifyPaymentDisputed(directus, { organizationId: orgId, memberId, amount, currency: dispute.currency ?? tx.currency, stage: 'lost', ...testMode });
}

async function handlePaymentIntentCanceled(directus: ReturnType<typeof getTypedDirectus>, paymentIntent: Stripe.PaymentIntent) {
	console.log('Payment Intent Canceled:', paymentIntent.id);
	// Similar handling as failed payment
	await handlePaymentIntentFailed(directus, paymentIntent);
}

/**
 * A charge's balance transaction: its id, its `available_on`, and Stripe's
 * actual cost of the charge
 * (spec-payments-exact §1.4): on the platform account for a destination
 * charge, on the connected account for a direct charge (every owner payment
 * since D-1; `account` is the event's). Stripe's cost alone: the
 * `fee_details` of type `stripe_fee` and `tax`, never the whole `fee`, which
 * on a direct charge includes the platform's application fee
 * (fee-booking.ts `stripeCostOf`). Null when it cannot be read: these are a
 * record, not a reason to fail the webhook.
 */
async function stripeFeeOf(stripe: Stripe, charge: Stripe.Charge, account?: string | null): Promise<Stripe.BalanceTransaction | null> {
	try {
		const bt = charge.balance_transaction;
		if (bt && typeof bt === 'object') return bt;
		const full = await stripe.charges.retrieve(charge.id, { expand: ['balance_transaction'] }, account ? { stripeAccount: account } : undefined);
		const got = full.balance_transaction;
		return got && typeof got === 'object' ? got : null;
	} catch (err) {
		console.warn(`Could not read Stripe's fee for charge ${charge.id}:`, (err as Error).message);
		return null;
	}
}

/** The intent's charge, read with its balance transaction, written as `charge.succeeded` would. */
async function fillChargeOfIntent(directus: ReturnType<typeof getTypedDirectus>, stripe: Stripe, pi: Stripe.PaymentIntent, account?: string | null) {
	const chargeId = idOf(pi.latest_charge);
	if (!chargeId || pi.metadata?.kind === 'ai_credits') return;
	try {
		const charge = await stripe.charges.retrieve(chargeId, { expand: ['balance_transaction'] }, account ? { stripeAccount: account } : undefined);
		if (charge?.status === 'succeeded') await handleChargeSucceeded(directus, charge, stripe, account);
	} catch (err) {
		console.warn(`Could not read charge ${chargeId} of ${pi.id}:`, (err as Error).message);
	}
}

async function handleChargeSucceeded(directus: ReturnType<typeof getTypedDirectus>, charge: Stripe.Charge, stripe?: Stripe, account?: string | null) {
	console.log('Charge Succeeded:', charge.id);

	// Update transaction with charge details
	try {
		// Find transaction by payment intent ID
		const paymentIntentId =
			typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
		const transactions = await directus.request(
			readItems('payment_transactions', {
				filter: {
					stripe_payment_intent_id: { _eq: paymentIntentId },
				},
			})
		);

		const transaction = transactions?.[0];
		if (transaction) {
			// Events arrive in any order. If a refund already landed it wrote the
			// net the transaction still holds — never put the gross back over it,
			// or a redelivered refund would reverse the money a second time.
			const netAlreadySet = transaction.net_amount != null;
			const bt = stripe ? await stripeFeeOf(stripe, charge, account) : null;
			const availableOn = utcDayOfUnix(bt?.available_on);
			// A card fee on a debit or prepaid card (D-A: the funding is known only
			// at confirm): marked, and the treasurer told. Nothing is refunded
			// without a person (plan §3 rule 8); books rule 9 watches it.
			const md = (transaction.metadata && typeof transaction.metadata === 'object' ? transaction.metadata : {}) as Record<string, string>;
			const funding = charge.payment_method_details?.card?.funding;
			const feeOnDebit = (funding === 'debit' || funding === 'prepaid') && Number(transaction.convenience_fee) > 0 && md.fee_on_debit !== '1';
			// The card brand or bank name, so the receipt and My account say "Visa
			// ••4242" for a method that was not saved (2.6).
			const methodBrand = charge.payment_method_details?.card?.brand || charge.payment_method_details?.us_bank_account?.bank_name || null;
			const newBrand = !!methodBrand && md.method_brand !== methodBrand;
			const nextMd = { ...md, ...(feeOnDebit ? { fee_on_debit: '1' } : {}), ...(newBrand ? { method_brand: methodBrand } : {}) };
			await directus.request(
				updateItem('payment_transactions', transaction.id, {
					stripe_charge_id: charge.id,
					receipt_url: charge.receipt_url,
					stripe_payment_method: charge.payment_method_details?.type as PaymentTransaction['stripe_payment_method'],
					last4:
						charge.payment_method_details?.card?.last4 ||
						charge.payment_method_details?.us_bank_account?.last4 ||
						null,
					// `processing_fee` is retired; the fee fields say what each part was.
					platform_fee: (charge.application_fee_amount ?? 0) / 100,
					...(bt ? { stripe_fee: stripeCostOf(bt) / 100 } : {}),
					...(bt?.id ? { balance_transaction: bt.id } : {}),
					...(availableOn ? { available_on: availableOn } : {}),
					...(netAlreadySet ? {} : { net_amount: charge.amount_captured / 100 }),
					...(feeOnDebit || newBrand ? { metadata: nextMd as unknown as PaymentTransaction['metadata'] } : {}),
				})
			);
			if (feeOnDebit) await notifyFeeOnDebit(directus, transaction, funding!);
		}
	} catch (err) {
		console.error('Error updating transaction with charge details:', err);
	}
}

/**
 * The in-app refunds on a charge (their metadata names an approval, 4.4a),
 * oldest first, from Stripe's list on the account that took it. A refund
 * Stripe failed or canceled is left out. The test doubles have no `refunds`:
 * none. A list that fails throws, so Stripe resends and nothing is booked by
 * the wrong lines.
 */
async function inAppRefundsOf(stripe: Stripe | undefined, charge: Stripe.Charge, account: string | null | undefined): Promise<Stripe.Refund[]> {
	const listed = (charge as { refunds?: { data?: Stripe.Refund[] } }).refunds?.data;
	let all: Stripe.Refund[] = Array.isArray(listed) && listed.length ? listed : [];
	if (!all.length && stripe && (stripe as { refunds?: unknown }).refunds && charge.amount_refunded > 0) {
		const page = await stripe.refunds.list({ charge: charge.id, limit: 100 }, account ? { stripeAccount: account } : undefined);
		all = page.data;
	}
	return all
		.filter((r) => r.status !== 'failed' && r.status !== 'canceled' && !!refundFromMetadata(r.metadata as Record<string, unknown>))
		.sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

async function handleChargeRefunded(directus: ReturnType<typeof getTypedDirectus>, charge: Stripe.Charge, stripe?: Stripe, account?: string | null) {
	console.log('Charge Refunded:', charge.id);

	try {
		// By charge id (set by charge.succeeded) — or by the PaymentIntent, because
		// Stripe does not order events and a refund can be processed before
		// charge.succeeded ever stamped the charge id on the row.
		const paymentIntentId =
			typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
		let transaction = (
			(await directus.request(
				readItems('payment_transactions', { filter: { stripe_charge_id: { _eq: charge.id } }, limit: 1 })
			)) as any[]
		)?.[0];
		if (!transaction && paymentIntentId) {
			transaction = (
				(await directus.request(
					readItems('payment_transactions', {
						filter: {
							stripe_payment_intent_id: { _eq: paymentIntentId },
							status: { _in: ['succeeded', 'refunded'] },
						},
						limit: 1,
					})
				)) as any[]
			)?.[0];
		}
		if (!transaction) {
			console.log(`Refund for charge ${charge.id}: no booked transaction — nothing to reverse`);
			return;
		}

		// A DELTA against what the row still holds: a replay is 0, a second
		// partial refund is only the new part (core/shared/billing/refund.ts).
		const plan = planChargeRefund(transaction, charge);
		if (plan.delta <= 0) {
			console.log(`Refund for charge ${charge.id} already applied — skipping duplicate`);
			return;
		}

		// In-app refunds (4.4a) are booked by their own lines, each under
		// `refund:<re_id>`; the rest of the delta (a refund made in Stripe's
		// dashboard) as before.
		const inApp = await inAppRefundsOf(stripe, charge, account);
		if (inApp.length) {
			await bookInAppRefunds(directus, transaction, charge, plan, inApp, paymentIntentId ?? null);
			return;
		}

		// Take it back off the payment's allocations (allocate.ts): credit
		// first, then newest due first, as `refund` rows keyed by the charge
		// and its refunded-to-date amount; the charges move by the same lines.
		// BEFORE the transaction's net is written: the net is the delta guard,
		// so a reversal that fails here throws, Stripe resends, and the resend
		// still sees a delta and finishes the reversal (reverseTransaction
		// reuses rows already written under this refund_ref and moves only the
		// charges that do not show them yet).
		const txOrg = typeof transaction.organization === 'string' ? transaction.organization : transaction.organization?.id;
		// The owner's fee was never allocated, so it is returned last: allocations
		// take the refund first, the fee only once they are whole (fee-booking.ts).
		const deltaCents = Math.round(plan.delta * 100);
		const grossCents = Math.round((Number(transaction.amount) || 0) * 100);
		const refund = splitRefundForFee({
			grossCents,
			feeCents: Math.round((Number(transaction.convenience_fee) || 0) * 100),
			refundedBeforeCents: charge.amount_refunded - deltaCents,
			refundedAfterCents: charge.amount_refunded,
		});
		const feeBefore = splitRefundForFee({
			grossCents,
			feeCents: Math.round((Number(transaction.convenience_fee) || 0) * 100),
			refundedBeforeCents: 0,
			refundedAfterCents: charge.amount_refunded - deltaCents,
		}).feeToDateCents;
		if (txOrg && refund.allocDeltaCents > 0) {
			const { paidChargeIds, concurrent } = await reverseTransaction(directus, {
				orgId: txOrg,
				transactionId: transaction.id,
				memberId: (typeof transaction.member === 'string' ? transaction.member : transaction.member?.id) || null,
				date: allocationDate(),
				refundCents: refund.allocDeltaCents,
				refundRef: `${charge.id}:${charge.amount_refunded}`,
				refundedToDateCents: refund.allocToDateCents,
			});
			for (const id of paidChargeIds) await closeWaiversOfPaidCharge(txOrg, id);
			if (concurrent) {
				// Another delivery of this refund wrote the rows (payment_allocations.dedupe_key)
				// and writes the net and the ledger entry; if it fails, Stripe's resend finishes.
				console.log(`Refund for charge ${charge.id} is being applied by a concurrent delivery — skipping duplicate`);
				return;
			}
		}

		await directus.request(
			updateItem('payment_transactions', transaction.id, {
				status: plan.status,
				net_amount: plan.netAfter,
				stripe_charge_id: charge.id,
			})
		);

		await recordRefundInLedger(directus, {
			organizationId: (typeof transaction.organization === 'string' ? transaction.organization : transaction.organization?.id) || null,
			memberId: (typeof transaction.member === 'string' ? transaction.member : transaction.member?.id) || null,
			transactionId: transaction.id ?? null,
			amount: plan.delta,
			currency: transaction.currency ?? charge.currency ?? null,
			description: transaction.description || null,
			reference: paymentIntentId ?? charge.id,
			fullyRefunded: plan.fullyRefunded,
			feeCents: refund.feeToDateCents - feeBefore,
		});
	} catch (err) {
		// Rethrown: the webhook answers with an error and Stripe resends. The
		// net is written last, so a resend sees the same delta and completes.
		console.error('Error updating refunded transaction:', err);
		throw err;
	}
}

/**
 * A refund delta on a payment that has in-app refunds (4.4a, spec-payments-desk
 * §6.4). Each in-app refund not yet booked on the transaction
 * (`metadata.refunds_booked`) is taken back by its own lines (`picks`: the
 * charges it names, the rest off held credit) under `refund:<re_id>`, its fee
 * part added to `fee_refunded`. Whatever is left of the delta (a dashboard
 * refund) comes off fee-last from what was given back so far. The net, the
 * fee given back and the booked list are written last, so a reversal that
 * fails throws and Stripe's resend finishes it (rows already written under a
 * ref are found, not written twice).
 */
async function bookInAppRefunds(
	directus: ReturnType<typeof getTypedDirectus>,
	transaction: any,
	charge: Stripe.Charge,
	plan: ReturnType<typeof planChargeRefund>,
	inApp: Stripe.Refund[],
	reference: string | null,
) {
	const orgId = idOf(transaction.organization);
	const memberId = idOf(transaction.member);
	const md = (transaction.metadata && typeof transaction.metadata === 'object' ? transaction.metadata : {}) as Record<string, unknown>;
	const booked = new Set(Array.isArray(md.refunds_booked) ? (md.refunds_booked as unknown[]).map(String) : []);
	const grossCents = Math.round((Number(transaction.amount) || 0) * 100);
	const feeCents = Math.round((Number(transaction.convenience_fee) || 0) * 100);
	const deltaCents = Math.round(plan.delta * 100);
	const refundedBefore = charge.amount_refunded - deltaCents;
	let feeRefunded = feeRefundedOf(transaction);
	let left = deltaCents;
	let feeThisDelta = 0;
	// Another delivery of this event writing the same rows (payment_allocations.dedupe_key)
	// writes the net and the ledger entry too; this one stops before them (4.6).
	let concurrent = false;
	const date = allocationDate();
	for (const re of inApp) {
		if (booked.has(re.id) || left <= 0) continue;
		const ask = refundFromMetadata(re.metadata as Record<string, unknown>)!;
		const amount = Math.min(re.amount, left);
		const linesCents = ask.lines.reduce((s, l) => s + l.cents, 0);
		const split = splitDelta({ grossCents, feeCents, refundedBeforeCents: refundedBefore + (deltaCents - left), feeRefundedBeforeCents: feeRefunded, deltaCents: amount, asked: { linesCents, feeCents: ask.feeCents } });
		if (orgId && split.allocCents > 0) {
			const picks = ask.lines.filter((l) => l.chargeId && l.cents > 0).map((l) => ({ chargeId: l.chargeId!, cents: l.cents }));
			const picked = picks.reduce((s, p) => s + p.cents, 0);
			const done = await reverseTransaction(directus, {
				orgId,
				transactionId: String(transaction.id),
				memberId,
				date,
				refundCents: split.allocCents,
				refundRef: `refund:${re.id}`,
				...(picked <= split.allocCents ? { picks } : {}),
			});
			for (const id of done.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);
			concurrent ||= done.concurrent;
		}
		feeRefunded += split.feeCents;
		feeThisDelta += split.feeCents;
		left -= amount;
		booked.add(re.id);
	}
	if (left > 0 && orgId) {
		// A dashboard refund in the same delta: fee last, from what was given back so far.
		const split = splitDelta({ grossCents, feeCents, refundedBeforeCents: refundedBefore + (deltaCents - left), feeRefundedBeforeCents: feeRefunded, deltaCents: left });
		if (split.allocCents > 0) {
			const done = await reverseTransaction(directus, {
				orgId,
				transactionId: String(transaction.id),
				memberId,
				date,
				refundCents: split.allocCents,
				refundRef: `${charge.id}:${charge.amount_refunded}`,
			});
			for (const id of done.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);
			concurrent ||= done.concurrent;
		}
		feeRefunded += split.feeCents;
		feeThisDelta += split.feeCents;
	}
	if (concurrent) {
		console.log(`Refund for charge ${charge.id} is being applied by a concurrent delivery — skipping duplicate`);
		return;
	}
	await directus.request(
		updateItem('payment_transactions', transaction.id, {
			status: plan.status,
			net_amount: plan.netAfter,
			stripe_charge_id: charge.id,
			fee_refunded: feeRefunded / 100,
			metadata: { ...md, refunds_booked: [...booked] },
		} as any)
	);
	await recordRefundInLedger(directus, {
		organizationId: orgId,
		memberId,
		transactionId: transaction.id ?? null,
		amount: plan.delta,
		currency: transaction.currency ?? charge.currency ?? null,
		description: transaction.description || null,
		reference: reference ?? charge.id,
		fullyRefunded: plan.fullyRefunded,
		feeCents: feeThisDelta,
		actorName: 'Refund approved by the board',
	});
}

/**
 * A refund Stripe could not send after it was booked (a bank refund that
 * failed). An in-app refund's rows (`refund:<re_id>`) are booked back line for
 * line (`refund-failed:<re_id>`), its fee taken off `fee_refunded`, the net
 * and status put back; once only (the rows' keys and the booked list). A
 * dashboard refund's rows cannot be told apart, so only the treasurer is
 * told. Either way the treasurer hears of it.
 */
async function handleRefundFailed(directus: ReturnType<typeof getTypedDirectus>, refund: Stripe.Refund) {
	const piId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
	const chargeId = typeof refund.charge === 'string' ? refund.charge : refund.charge?.id;
	const tx = piId
		? await transactionOfIntent(directus, piId, ['id', 'organization', 'member', 'amount', 'net_amount', 'convenience_fee', 'fee_refunded', 'status', 'metadata', 'currency', 'description'])
		: null;
	const orgId = tx ? idOf(tx.organization) : null;
	if (!tx || !orgId) {
		console.log(`Refund ${refund.id} failed: no booked transaction`);
		return;
	}
	const md = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, unknown>;
	const failed = new Set(Array.isArray(md.refunds_failed) ? (md.refunds_failed as unknown[]).map(String) : []);
	if (failed.has(refund.id)) return;
	const ask = refundFromMetadata(refund.metadata as Record<string, unknown>);
	let putBack = 0;
	if (ask) {
		const r = await rebookReversal(directus, {
			orgId,
			transactionId: String(tx.id),
			memberId: idOf(tx.member),
			refundRef: `refund:${refund.id}`,
			rebookRef: `refund-failed:${refund.id}`,
			date: allocationDate(),
		});
		putBack = r?.cents ?? 0;
		const net = Math.round((Number(tx.net_amount ?? tx.amount) || 0) * 100) + refund.amount;
		const feeBack = Math.min(ask.feeCents, Math.round((Number(tx.fee_refunded) || 0) * 100));
		await directus.request(
			updateItem('payment_transactions', tx.id, {
				status: 'succeeded',
				net_amount: Math.min(net, Math.round((Number(tx.amount) || 0) * 100)) / 100,
				fee_refunded: (Math.round((Number(tx.fee_refunded) || 0) * 100) - feeBack) / 100,
				metadata: { ...md, refunds_failed: [...failed, refund.id] },
			} as any)
		);
	}
	try {
		const staff = await paymentStaffUserIds(directus, orgId, 'treasurer');
		const amount = `$${(refund.amount / 100).toFixed(2)}`;
		await notifyUsers({
			organizationId: orgId,
			recipientUserIds: staff,
			category: 'payment',
			subject: 'A refund did not go through',
			message: ask
				? `Stripe could not send the ${amount} refund${chargeId ? ` (${chargeId})` : ''}. The money is back on the owner's account as paid${putBack ? '' : ' (nothing had been booked yet)'}; refund it by check or try again.`
				: `Stripe could not send a ${amount} refund made in Stripe's dashboard${chargeId ? ` (${chargeId})` : ''}. Check the payment's lines in HOA Connect.`,
			path: '/admin/payments',
		});
	} catch (e) {
		console.error('[stripe/webhook] refund-failed notice failed:', e);
	}
}

// Build the org's active_addons map from the subscription's line items. Each
// known add-on has a configured recurring Price per interval (monthly, yearly;
// per test/live mode); if any of them is among the items, the add-on is active.
// (core/shared/billing/addons.ts)
function reconcileActiveAddons(subscription: Stripe.Subscription): Record<string, boolean> {
	return activeAddonsFromPrices(
		(subscription.items?.data || []).map((it) => it.price?.id),
		addonPriceIds()
	);
}

async function handleSubscriptionEvent(directus: ReturnType<typeof getTypedDirectus>, stripe: Stripe, snapshot: Stripe.Subscription, eventType: string) {
	let subscription = snapshot;
	console.log('Subscription Event:', eventType, subscription.id);

	const customerId = subscription.customer as string;

	// Agency billing: route to a billing_accounts row first (one customer + one
	// subscription spanning many orgs). Child orgs resolve entitlement UP to the
	// account, so we must NOT touch their own fields here. Match by subscription
	// id first, then customer id. (docs/plan-agency-multi-property-billing.md §7)
	if (await routeBillingAccountSubscription(directus, subscription, eventType)) {
		return;
	}

	try {
		// Find organization by stripe_customer_id
		const organizations = await directus.request(
			readItems('hoa_organizations', {
				filter: {
					stripe_customer_id: { _eq: customerId },
				},
			})
		);

		const org = organizations?.[0];
		// The event holds the subscription as it was when it was sent, and Stripe does
		// not keep events in order: a late one would turn an add-on back on unbilled,
		// or off while billed. Use the subscription as it is now. `deleted` is final.
		if (org && eventType !== 'customer.subscription.deleted') {
			subscription = await stripe.subscriptions.retrieve(snapshot.id);
		}
		// An unpaid checkout (incomplete / incomplete_expired) never moves the org.
		const orgStatus = orgStatusForStripeSubscription(subscription.status, eventType);
		if (org && orgStatus === null) {
			console.log(`Subscription ${subscription.id} is ${subscription.status} — org ${org.id} left as is`);
			// A signup whose first payment never completed (Stripe gives up after 23 h).
			// Not one the board replaced with another plan, nor one left behind by a
			// community that has since paid.
			if (subscription.status === 'incomplete_expired' && !subscription.metadata?.replaced && org.subscription_status !== 'active') {
				await openAutoSupportRequest({
					autoKey: `signup_incomplete:${subscription.id}`,
					category: 'billing',
					subject: `A signup didn't complete: ${org.name || org.slug || org.id}`,
					body: `Subscription ${subscription.id} expired before its first payment went through. The community is still on its signup trial; it may need a hand.`,
					organizationId: org.id,
				});
			}
		} else if (org && endedAnother(org, subscription, eventType)) {
			console.log(`Subscription ${subscription.id} ended, but org ${org.id} is on ${org.stripe_subscription_id} — left as is`);
		} else if (org && orgStatus) {
			const updateData: Record<string, any> = {
				stripe_subscription_id: subscription.id,
				subscription_status: orgStatus,
			};

			// Update trial end date
			if (subscription.trial_end) {
				updateData.trial_ends_at = new Date(subscription.trial_end * 1000).toISOString();
			}

			// Get the price ID to determine billing cycle
			const priceItem = subscription.items?.data?.[0];
			if (priceItem?.price?.recurring?.interval) {
				updateData.billing_cycle = priceItem.price.recurring.interval === 'year' ? 'yearly' : 'monthly';
			}

			// Reconcile paid add-ons from the subscription's line items (Stripe is
			// the source of truth; keeps active_addons from drifting).
			// The phone keys follow docs/spec-phone-line.md §11.4: a free community
			// keeps them, losing the subscription turns them off.
			updateData.active_addons = phoneAddonsAfterReconcile(org, orgStatus, reconcileActiveAddons(subscription));

			await directus.request(updateItem('hoa_organizations', org.id, updateData));
			console.log(`Updated organization ${org.id} subscription status to ${orgStatus}`);

			// A connection add-on the reconcile turned off pauses that category's
			// connections, as the toggle does (docs/spec-connections.md). Never throws.
			await pauseConnectionsForAddonChange(org.id, org.active_addons, updateData.active_addons);

			// The same for the phone line: suspend or restore it as the keys moved.
			// A replay finds before and after equal and does nothing. Never throws.
			await applyPhoneAddonChange(org.id, org.active_addons, updateData.active_addons);

			// Tell HOA Connect when a community starts paying (launch-followups
			// Session 2). Only on the move into active: a replay or a renewal finds
			// it active already. After the write, and never able to fail the event.
			if (orgStatus === 'active' && org.subscription_status !== 'active') {
				await notifySubscriptionActivated({
					orgId: org.id,
					orgName: org.name || org.slug || org.id,
					previousStatus: org.subscription_status ?? null,
					band: subscription.metadata?.band_slug || null,
					units: subscription.metadata?.units || null,
					interval: priceItem?.price?.recurring?.interval ?? null,
				}).catch((e: any) => console.error('Subscription notice failed:', e?.message ?? e));
			}
		} else {
			console.log(`No organization found for customer ${customerId}`);
		}
	} catch (err) {
		// Thrown on, so the ledger says `failed` and Stripe sends the event again:
		// swallowed, a cancellation could leave a paid add-on on for good.
		console.error('Error updating organization subscription:', err);
		throw err;
	}
}

// Handler for invoice events (important for subscription renewals)
async function handleInvoiceEvent(directus: ReturnType<typeof getTypedDirectus>, invoice: AcaciaInvoice, eventType: string) {
	console.log('Invoice Event:', eventType, invoice.id);

	const customerId = invoice.customer as string;
	const subscriptionId = invoice.subscription as string;

	// Agency billing: route to a billing_accounts row first (see above).
	if (await routeBillingAccountInvoice(directus, invoice, eventType)) {
		return;
	}

	try {
		// Find organization by stripe_customer_id
		const organizations = await directus.request(
			readItems('hoa_organizations', {
				filter: {
					stripe_customer_id: { _eq: customerId },
				},
			})
		);

		const org = organizations?.[0];
		if (org) {
			if (eventType === 'invoice.paid') {
				// Subscription renewal successful
				await directus.request(
					updateItem('hoa_organizations', org.id, {
						subscription_status: 'active',
					})
				);
				console.log(`Organization ${org.id} subscription renewed successfully`);

				// The first payment can arrive before customer.subscription.updated
				// does, so this is the other place a community becomes active. A
				// renewal finds it active already and sends nothing.
				if (org.subscription_status !== 'active') {
					const meta = (invoice as any).subscription_details?.metadata ?? {};
					await notifySubscriptionActivated({
						orgId: org.id,
						orgName: org.name || org.slug || org.id,
						previousStatus: org.subscription_status ?? null,
						band: meta.band_slug || null,
						units: meta.units || null,
						interval: (invoice as any).lines?.data?.[0]?.price?.recurring?.interval ?? null,
					}).catch((e: any) => console.error('Subscription notice failed:', e?.message ?? e));
				}
			} else if (eventType === 'invoice.payment_failed') {
				// Payment failed - might need to handle grace period
				console.log(`Payment failed for organization ${org.id}`);
				// One support entry per failed invoice, however many retries (Phase 3).
				await openAutoSupportRequest({
					autoKey: `payment_failed:${invoice.id}`,
					category: 'billing',
					subject: `Payment failed: ${org.name || org.slug || org.id}`,
					body: `Invoice ${invoice.id} for ${(invoice.amount_due ?? 0) / 100} ${String(invoice.currency ?? 'usd').toUpperCase()} failed (attempt ${invoice.attempt_count ?? 1}). Stripe retries on its schedule; the community's admins see it in Settings → Subscription.`,
					organizationId: org.id,
				});
			}
		}
	} catch (err) {
		console.error('Error handling invoice event:', err);
	}
}

// --- Stripe Connect handlers ---

// Sync an org's onboarding state whenever its Express account changes.
async function handleConnectAccountUpdated(directus: ReturnType<typeof getTypedDirectus>, account: Stripe.Account, stripe?: Stripe) {
	console.log('Connect Account Updated:', account.id, {
		charges_enabled: account.charges_enabled,
		payouts_enabled: account.payouts_enabled,
		details_submitted: account.details_submitted,
	});

	// Derive a simple onboarding status from the Stripe account flags.
	let onboardingStatus: 'none' | 'pending' | 'restricted' | 'active';
	if (account.charges_enabled && account.payouts_enabled) {
		onboardingStatus = 'active';
	} else if (account.requirements?.disabled_reason) {
		onboardingStatus = 'restricted';
	} else {
		onboardingStatus = 'pending';
	}

	try {
		const organizations = await directus.request(
			readItems('hoa_organizations', {
				filter: { stripe_connect_account_id: { _eq: account.id } },
				limit: 1,
			})
		);

		const org = organizations?.[0];
		if (org) {
			await directus.request(
				updateItem('hoa_organizations', org.id, {
					connect_onboarding_status: onboardingStatus,
					connect_charges_enabled: account.charges_enabled ?? false,
					connect_payouts_enabled: account.payouts_enabled ?? false,
				})
			);
			console.log(`Updated organization ${org.id} connect status to ${onboardingStatus}`);
			// Apple Pay and Google Pay on direct charges need the pay sheet's hosts
			// registered on this account (spec-payments-owner §3.4): once, when it
			// first takes charges. Best-effort: the script repeats it.
			if (stripe && account.charges_enabled && org.connect_charges_enabled !== true) {
				try {
					const hosts = walletHostsFor(String(useRuntimeConfig().public?.appUrl ?? ''), org);
					if (hosts.length) await registerWalletDomains(stripe, account.id, hosts);
				} catch (err) {
					console.warn(`Wallet domains not registered on ${account.id}:`, (err as Error).message);
				}
			}
		} else {
			console.log(`No organization found for connect account ${account.id}`);
		}
	} catch (err) {
		console.error('Error syncing connect account status:', err);
	}
}

// A bank account on a community's Connect account was added, changed or
// deleted (in Stripe, by Stripe's verification, or by our own routes, whose
// rows this finds and leaves as they are). Cards are never payout accounts.
async function handleExternalAccountEvent(
	directus: ReturnType<typeof getTypedDirectus>,
	ba: { id: string; object?: string; currency?: string | null; status?: string | null },
	eventType: string,
	orgId: string | null,
	livemode: boolean
) {
	if (!orgId || !isUsdBankAccount(ba)) {
		console.log(`Ignoring ${eventType} ${ba?.id}: ${orgId ? 'not a USD bank account' : 'no community'}`);
		return;
	}
	if (eventType === 'account.external_account.deleted') {
		const rows = (await directus.request(
			readItems('payout_accounts' as any, {
				filter: { organization: { _eq: orgId }, stripe_external_account_id: { _eq: ba.id } } as any,
				fields: ['id', 'status'] as any,
				limit: 1,
			})
		)) as unknown as Array<{ id: string; status?: string | null }>;
		const row = rows?.[0];
		if (row && row.status !== 'removed') await markPayoutAccountRemoved(directus, row.id);
		console.log('Payout account removed:', ba.id, { organization: orgId, known: !!row });
		return;
	}
	const r = await upsertPayoutAccount(directus, orgId, ba as any, { livemode });
	console.log('Payout account synced:', eventType, ba.id, { organization: orgId, status: ba.status ?? null, created: r?.created ?? false });
}

// Connect payouts land in the association's own bank (D-1: direct charges,
// so payouts happen on the community's connected account). Stored and
// itemised by core/server/utils/payouts.ts; a failed one tells the treasurer
// once. A platform payout (no account) is Hue's and stored nowhere.
async function handleConnectPayoutEvent(
	directus: ReturnType<typeof getTypedDirectus>,
	stripe: Stripe,
	payout: Stripe.Payout,
	eventType: string,
	connectedAccountId: string | undefined
) {
	const r = await bookPayout({ directus, stripe, payout: payout as any, account: connectedAccountId });
	console.log('Connect Payout Event:', eventType, {
		payoutId: payout.id,
		account: connectedAccountId,
		amount: payout.amount / 100,
		status: r.status ?? payout.status,
		stored: r.skipped ?? (r.created ? 'created' : r.changed?.length ? `updated ${r.changed.join(',')}` : 'unchanged'),
		itemised: r.itemised ? `${r.itemised.named}/${r.itemised.payments} payments, ${r.itemised.items.length} items` : undefined,
	});
	if (!r.failedNow || !r.orgId) return;
	try {
		const staff = await paymentStaffUserIds(directus, r.orgId, 'treasurer');
		const amount = `$${(payout.amount / 100).toFixed(2)}`;
		await notifyUsers({
			organizationId: r.orgId,
			recipientUserIds: staff,
			category: 'payment',
			subject: 'A payout to your bank failed',
			message: `Stripe could not send the ${amount} payout (${payout.id}) to the bank${payout.failure_message ? `: ${payout.failure_message}` : ''}. The money stays in your Stripe balance; check the bank details in Stripe's dashboard.`,
			path: '/admin/bank',
		});
	} catch (e) {
		console.error('[stripe/webhook] payout-failed notice failed:', e);
	}
}

// --- Agency billing-account routing ---

/**
 * A late event saying a subscription ended, when the row is already on another
 * one: it must not cancel the one being paid for.
 */
function endedAnother(row: { stripe_subscription_id?: string | null }, subscription: Stripe.Subscription, eventType: string): boolean {
	const ended = eventType === 'customer.subscription.deleted' || subscription.status === 'canceled';
	if (!ended || row.stripe_subscription_id === subscription.id) return false;
	// Or a trial no card was ever entered for, which never counted.
	return !!row.stripe_subscription_id || !!subscription.pending_setup_intent;
}

/**
 * The billing account a subscription or its invoice is for: by the subscription on
 * file, else by the owner its metadata names, else by customer. The customer comes
 * last because one person's account and community can share it: a community's own
 * subscription is never the account's.
 */
async function billingAccountOf(
	directus: ReturnType<typeof getTypedDirectus>,
	of: { subscriptionId?: string | null; customerId: string; metadata?: Record<string, string> | null }
): Promise<any | null> {
	const find = async (filter: Record<string, any>) =>
		(await directus.request(readItems('billing_accounts', { filter, limit: 1 })))?.[0] ?? null;
	const bySubscription = of.subscriptionId ? await find({ stripe_subscription_id: { _eq: of.subscriptionId } }) : null;
	if (bySubscription) return bySubscription;
	if (of.metadata?.billing_account_id) return find({ id: { _eq: of.metadata.billing_account_id } });
	if (of.metadata?.organization_id) return null;
	return find({ stripe_customer_id: { _eq: of.customerId } });
}

// If this subscription belongs to a billing_accounts row, update THAT row and
// return true (caller skips the per-org branch). Match by subscription id
// first, then customer id. (docs/plan-agency-multi-property-billing.md §7)
async function routeBillingAccountSubscription(
	directus: ReturnType<typeof getTypedDirectus>,
	subscription: Stripe.Subscription,
	eventType: string
): Promise<boolean> {
	const customerId = subscription.customer as string;
	try {
		const account = await billingAccountOf(directus, { subscriptionId: subscription.id, customerId, metadata: subscription.metadata });
		if (!account) return false;

		// Nobody has paid, or entered a card for a trial: the card form was opened,
		// and maybe left. The account stays as it was (as a community does).
		if (isUnfinishedCheckout(subscription) || subscription.status === 'incomplete_expired') {
			console.log(`Subscription ${subscription.id} is ${subscription.status} — billing account ${account.id} left as is`);
			return true;
		}
		if (endedAnother(account, subscription, eventType)) {
			console.log(`Subscription ${subscription.id} ended, but billing account ${account.id} is on ${account.stripe_subscription_id} — left as is`);
			return true;
		}

		const mapped = mapStripeStatus(subscription.status);
		const updateData: Record<string, any> = {
			stripe_subscription_id: subscription.id,
			subscription_status: mapped.subscription_status,
			status: mapped.status,
		};
		if (subscription.trial_end) {
			updateData.trial_ends_at = new Date(subscription.trial_end * 1000).toISOString();
		}
		if (eventType === 'customer.subscription.deleted') {
			updateData.subscription_status = 'canceled';
			updateData.status = 'canceled';
		}

		const item = subscription.items?.data?.[0];
		if (typeof item?.quantity === 'number') updateData.seats_purchased = item.quantity;
		if (item?.price?.recurring?.interval) {
			updateData.billing_cycle = item.price.recurring.interval === 'year' ? 'yearly' : 'monthly';
		}

		await directus.request(updateItem('billing_accounts', account.id, updateData));
		console.log(`Updated billing account ${account.id} → ${updateData.subscription_status}`);
		return true;
	} catch (err) {
		console.error('Error routing billing-account subscription:', err);
		// Returning false would double-process via the org branch; the org branch
		// won't match an agency customer, so it's safe. Treat as handled.
		return true;
	}
}

async function routeBillingAccountInvoice(
	directus: ReturnType<typeof getTypedDirectus>,
	invoice: AcaciaInvoice,
	eventType: string
): Promise<boolean> {
	const customerId = invoice.customer as string;
	try {
		const account = await billingAccountOf(directus, {
			subscriptionId: invoice.subscription as string | null,
			customerId,
			metadata: (invoice as any).subscription_details?.metadata,
		});
		if (!account) return false;

		if (eventType === 'invoice.paid' && invoice.billing_reason === 'subscription_create' && !invoice.amount_paid) {
			// A trial's $0 first invoice: nobody paid. The subscription event sets the trial.
			console.log(`Invoice ${invoice.id} was for nothing — billing account ${account.id} left as is`);
		} else if (eventType === 'invoice.paid') {
			await directus.request(
				updateItem('billing_accounts', account.id, {
					subscription_status: 'active',
					status: 'active',
				})
			);
			console.log(`Billing account ${account.id} subscription renewed`);
		} else if (eventType === 'invoice.payment_failed') {
			// A card declined on the first invoice leaves nobody overdue: there is no
			// subscription yet, and the form is still open to try another card.
			const first = invoice.billing_reason === 'subscription_create';
			if (!first) {
				await directus.request(
					updateItem('billing_accounts', account.id, {
						subscription_status: 'past_due',
						status: 'past_due',
					})
				);
				console.log(`Billing account ${account.id} payment failed → past_due`);
			}
			await openAutoSupportRequest({
				autoKey: `payment_failed:${invoice.id}`,
				category: 'billing',
				subject: `Payment failed: ${account.name || 'an agency billing account'}`,
				body: `Invoice ${invoice.id} for ${(invoice.amount_due ?? 0) / 100} ${String(invoice.currency ?? 'usd').toUpperCase()} failed (attempt ${invoice.attempt_count ?? 1}). ${first ? 'It was the first payment, so the account is not subscribed yet.' : 'The account is past due.'}`,
				billingAccountId: account.id,
			});
		}
		return true;
	} catch (err) {
		console.error('Error routing billing-account invoice:', err);
		return true;
	}
}

/** An allocation failure after the transaction row was written: rethrown so Stripe resends. */
class AllocationFailed extends Error {
	constructor(readonly inner: unknown) {
		super('allocation failed');
	}
}

/** The facts an online payment is booked on (D-60); a failed read is a failed booking, so Stripe resends. */
/** Whether a transaction has its payment rows (a complete booking). */
async function hasAllocations(directus: ReturnType<typeof getTypedDirectus>, orgId: string, transactionId: string): Promise<boolean> {
	const rows = (await directus.request(
		readItems('payment_allocations', {
			filter: { transaction: { _eq: transactionId }, organization: { _eq: orgId }, kind: { _in: ['payment', 'credit'] } },
			fields: ['id'],
			limit: 1,
		} as any)
	)) as unknown[];
	return rows.length > 0;
}

/** The months a pay-ahead payment pays (core/server/utils/pay-ahead.ts); a failure makes Stripe resend. */
async function postPayAheadOrThrow(directus: ReturnType<typeof getTypedDirectus>, orgId: string, memberId: string | null, pi: Stripe.PaymentIntent): Promise<string[]> {
	try {
		return await postPayAhead(directus, { orgId, memberId, metadata: pi.metadata, paymentIntentId: pi.id });
	} catch (err) {
		throw new AllocationFailed(err);
	}
}

async function readOnlineBookingOrThrow(directus: ReturnType<typeof getTypedDirectus>, orgId: string, memberId: string | null, chargeIds: string[]) {
	try {
		return await readOnlineBooking(directus, orgId, memberId, chargeIds);
	} catch (err) {
		throw new AllocationFailed(err);
	}
}

/** At most this many active saved methods per member (spec-payments-owner §3.2). */
const MAX_SAVED_METHODS = 5;

/**
 * "Use this next time" (spec-payments-owner §3.2): a direct charge made with
 * `setup_future_usage` and a payment method saves that method on
 * `payment_methods`, keyed by its Stripe id, so a replay or the
 * processing-then-succeeded pair saves it once. The row is the payer's: the
 * representative's own when one paid. A method already saved is touched
 * instead (`date_updated` is the sheet's "last used"). A sixth active method
 * disables the least recently used one that autopay does not use. One write
 * per row: no author is shown on a method. Best-effort: a missed save is not
 * money, and never fails the webhook.
 */
async function saveMethodOfIntent(
	directus: ReturnType<typeof getTypedDirectus>,
	stripe: Stripe,
	pi: Stripe.PaymentIntent,
	account?: string | null,
): Promise<void> {
	try {
		const md = (pi.metadata ?? {}) as Record<string, string>;
		const orgId = md.organization_id;
		const payerId = md.paid_by_member_id || md.member_id;
		const pmId = idOf(pi.payment_method);
		const customerId = idOf(pi.customer);
		// Only a direct charge's method lives on the connected account.
		if (!account || !orgId || !payerId || !pmId || !customerId || md.kind === 'ai_credits') return;
		const rows = (await directus.request(
			readItems('payment_methods', {
				filter: { organization: { _eq: orgId }, member: { _eq: payerId } },
				fields: ['id', 'stripe_payment_method_id', 'status', 'is_autopay', 'sort', 'date_created', 'date_updated'],
				limit: -1,
			}),
		)) as Array<{ id: string; stripe_payment_method_id?: string | null; status?: string | null; is_autopay?: boolean | null; sort?: number | null; date_created?: string | null; date_updated?: string | null }>;
		const saving = !!pi.setup_future_usage;
		const existing = rows.find((r) => r.stripe_payment_method_id === pmId);
		if (existing) {
			// Paid with it again: the update stamps date_updated. A disabled one comes back only when saved again.
			await directus.request(
				updateItem('payment_methods', existing.id, { status: saving ? 'active' : (existing.status ?? 'active') } as any),
			);
			return;
		}
		if (!saving) return;
		const pm = await stripe.paymentMethods.retrieve(pmId, undefined, { stripeAccount: account });
		const type: 'card' | 'us_bank_account' = pm.type === 'us_bank_account' ? 'us_bank_account' : 'card';
		const created = (await directus.request(
			createItem('payment_methods', {
				organization: orgId,
				member: payerId,
				stripe_customer_id: customerId,
				stripe_payment_method_id: pmId,
				type,
				last4: (type === 'card' ? pm.card?.last4 : pm.us_bank_account?.last4) ?? null,
				brand: (type === 'card' ? pm.card?.brand : pm.us_bank_account?.bank_name) ?? null,
				status: 'active',
				is_autopay: false,
				sort: rows.reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0) + 1,
			} as any),
		)) as { id?: string } | null;
		const active = rows.filter((r) => r.status !== 'disabled');
		if (active.length + 1 > MAX_SAVED_METHODS) {
			const stamp = (r: (typeof rows)[number]) => Date.parse(r.date_updated ?? r.date_created ?? '') || 0;
			const oldest = active.filter((r) => !r.is_autopay && r.id !== created?.id).sort((a, b) => stamp(a) - stamp(b))[0];
			if (oldest) await directus.request(updateItem('payment_methods', oldest.id, { status: 'disabled' } as any));
		}
		console.log(`Saved ${type} ${pmId} for member ${payerId} in ${orgId}`);
	} catch (err) {
		console.warn(`Payment method of ${pi.id} not saved:`, (err as Error).message);
	}
}

/**
 * A card fee charged on a debit or prepaid card (spec-payments-owner §3.3,
 * D-A): the treasurer is told to refund it. Best-effort, like the other
 * payment notices; `fee_on_debit` on the row is the record books rule 9 reads.
 */
async function notifyFeeOnDebit(directus: ReturnType<typeof getTypedDirectus>, tx: any, funding: string): Promise<void> {
	try {
		const orgId = idOf(tx.organization);
		if (!orgId) return;
		const memberId = idOf(tx.member);
		const [member] = memberId
			? ((await directus.request(
					readItems('hoa_members', { filter: { id: { _eq: memberId } }, fields: ['first_name', 'last_name'], limit: 1 }),
				)) as Array<{ first_name?: string | null; last_name?: string | null }>)
			: [];
		const name = [member?.first_name, member?.last_name].filter(Boolean).join(' ') || 'the owner';
		const fee = `$${(Math.round(Number(tx.convenience_fee) * 100) / 100).toFixed(2)}`;
		const staff = await paymentStaffUserIds(directus, orgId, 'treasurer');
		if (!staff.length) return;
		const test = tx.livemode === false ? 'Test payment. ' : '';
		await notifyUsers({
			organizationId: orgId,
			recipientUserIds: staff,
			category: 'payment',
			subject: 'Refund a card fee',
			message: `${test}A card fee was charged on a ${funding} card: refund ${fee} to ${name}.`,
			path: '/admin/payments',
		});
	} catch (err) {
		console.warn('[payments] fee-on-debit notice failed:', (err as Error).message);
	}
}

/**
 * Book a payment's allocations and move its charges; a charge paid in full
 * closes any waiver still open on it. Throws `AllocationFailed`: the
 * transaction row is already written, and the webhook answers with an error
 * so Stripe resends; the resend finds the transaction with no allocations and
 * finishes it (completeBooking).
 */
async function allocatePaymentOrThrow(
	directus: ReturnType<typeof getTypedDirectus>,
	input: Parameters<typeof allocateTransaction>[1]
): Promise<{ lines: AllocLine[]; creditCents: number; replayed: boolean }> {
	let out: Awaited<ReturnType<typeof allocateTransaction>>;
	try {
		out = await allocateTransaction(directus, input);
	} catch (err) {
		throw new AllocationFailed(err);
	}
	if (input.chargeIds.length && !out.lines.some((l) => l.chargeId)) {
		console.warn('charge_ids matched no payment_requests in this organization:', input.chargeIds);
	}
	for (const id of out.paidChargeIds) await closeWaiversOfPaidCharge(input.orgId, id);
	return { lines: out.lines, creditCents: out.creditCents, replayed: out.replayed };
}

/**
 * Write the ledger's copy of a payment.
 *
 * Never throws: a webhook that fails is a webhook Stripe retries, and a retry
 * whose only failing step was the ledger write would re-run nothing (the
 * duplicate guard stops it) while Stripe kept trying. A missing entry is logged
 * loudly and left for a human; a retry storm is not.
 *
 * The actor is the PAYER, not an administrator — nobody with a session was
 * involved. When the member cannot be resolved the entry still reads correctly,
 * which is the whole reason actor details are denormalized onto every row.
 */
async function recordPaymentInLedger(
	directus: ReturnType<typeof getTypedDirectus>,
	input: {
		organizationId: string | null;
		memberId: string | null;
		/** The owner's representative who paid, when one did. */
		paidByMemberId?: string;
		transactionId: string | null;
		amount: number;
		currency: string | null;
		description: string | null;
		method: string | null;
		reference: string | null;
		source: 'stripe' | 'manual';
		/** The allocation lines booked for it, when any (docs/spec-funds.md §2). */
		lines?: AllocLine[] | null;
		creditCents?: number;
		/** The owner's processing fee in cents, inside `amount` and not allocated. */
		feeCents?: number;
	}
) {
	if (!input.organizationId) return;

	try {
		const { memberName, memberEmail, memberUser, organizationName } = await resolvePayer(directus, input.organizationId, input.memberId);
		const actor = input.paidByMemberId ? await resolvePayer(directus, input.organizationId, input.paidByMemberId) : { memberName, memberEmail, memberUser };

		const entry = buildPaymentRecordedEntry({
			organizationId: input.organizationId,
			organizationName,
			payment: {
				transactionId: input.transactionId,
				memberId: input.memberId,
				memberName,
				amount: input.amount,
				currency: input.currency,
				description: input.description,
				method: input.method,
				reference: input.reference,
				feeCents: input.feeCents,
			},
			status: 'succeeded',
			source: input.source,
			actor: {
				userId: actor.memberUser,
				name: actor.memberName || 'An online payment',
				email: actor.memberEmail,
			},
			occurredAt: new Date().toISOString(),
		});

		if (entry) {
			await writeAuditEntry(
				input.lines?.length
					? { ...entry, payload: { ...entry.payload, allocations: allocationsByFund(input.lines), credit: (input.creditCents ?? 0) / 100 } }
					: entry
			);
		}
	} catch (err) {
		console.error('[stripe/webhook] ledger write failed for payment', input.reference, err);
	}
}

/** Who paid (denormalized onto the ledger row) and the org's name. */
async function resolvePayer(
	directus: ReturnType<typeof getTypedDirectus>,
	organizationId: string,
	memberId: string | null
) {
	let memberName: string | null = null;
	let memberEmail: string | null = null;
	let memberUser: string | null = null;

	if (memberId) {
		const rows = (await directus.request(
			readItems('hoa_members', {
				filter: { id: { _eq: memberId }, organization: { _eq: organizationId } },
				// No unit: it hangs off hoa_member_units → hoa_units, and one bad
				// nested path fails the WHOLE Directus query — which here would
				// mean a payment silently missing from the record. The
				// household's name is what a board reads anyway.
				fields: ['first_name', 'last_name', 'email', 'user'],
				limit: 1,
			})
		)) as any[];
		const m = rows?.[0];
		if (m) {
			memberName = [m.first_name, m.last_name].filter(Boolean).join(' ').trim() || null;
			memberEmail = m.email ?? null;
			memberUser = typeof m.user === 'string' ? m.user : (m.user?.id ?? null);
		}
	}

	const orgs = (await directus.request(
		readItems('hoa_organizations', {
			filter: { id: { _eq: organizationId } },
			fields: ['name'],
			limit: 1,
		})
	)) as any[];

	return { memberName, memberEmail, memberUser, organizationName: (orgs?.[0]?.name as string | undefined) ?? null };
}

/**
 * Write the ledger's copy of a refund — `amount` is this refund's delta. Never
 * throws, for the same reason as recordPaymentInLedger. The actor is the
 * platform: a refund is issued from the Stripe dashboard, not by the payer.
 */
async function recordRefundInLedger(
	directus: ReturnType<typeof getTypedDirectus>,
	input: {
		organizationId: string | null;
		memberId: string | null;
		transactionId: string | null;
		amount: number;
		currency: string | null;
		description: string | null;
		reference: string | null;
		fullyRefunded: boolean;
		/** The part of `amount` that was the owner's processing fee, in cents. */
		feeCents?: number;
		/** Who took it back: a refund (default), a returned bank payment, a lost dispute. */
		actorName?: string;
	}
) {
	if (!input.organizationId) return;
	try {
		const { memberName, organizationName } = await resolvePayer(directus, input.organizationId, input.memberId);
		const entry = buildPaymentRefundedEntry({
			organizationId: input.organizationId,
			organizationName,
			payment: {
				transactionId: input.transactionId,
				memberId: input.memberId,
				memberName,
				amount: input.amount,
				currency: input.currency,
				description: input.description,
				reference: input.reference,
				feeCents: input.feeCents,
			},
			fullyRefunded: input.fullyRefunded,
			actor: { userId: null, name: input.actorName ?? 'Stripe refund', email: null },
			occurredAt: new Date().toISOString(),
		});
		if (entry) await writeAuditEntry(entry);
	} catch (err) {
		console.error('[stripe/webhook] ledger write failed for refund', input.reference, err);
	}
}

/**
 * The community a verified event is about (spec-pay-link §7.1 step 4), with
 * its connected account and the mode its events must be in
 * (spec-payments-exact §7): the community's when the event names one, the
 * platform's otherwise (subscriptions, invoices, AI credits, anything not a
 * community's). A dues payment names its community in metadata (the charge
 * carries the intent's); a dispute through its payment's transaction; a
 * Connect account event and a payout are found by the account. One read for
 * the org.
 */
interface EventCommunity {
	orgId: string | null;
	/** The org id the object named, even when no such org exists (unknown_org). */
	namedOrgId: string | null;
	orgName: string | null;
	orgAccount: string | null;
	mode: StripeMode;
	via: EventVia;
}

const ORG_FIELDS = ['id', 'name', 'payments_test_mode', 'stripe_connect_account_id'];
type OrgRow = { id: string; name?: string | null; payments_test_mode?: boolean | null; stripe_connect_account_id?: string | null };

async function resolveEventCommunity(directus: ReturnType<typeof getTypedDirectus>, ev: Stripe.Event): Promise<EventCommunity> {
	const platform: EventCommunity = { orgId: null, namedOrgId: null, orgName: null, orgAccount: null, mode: platformStripeMode(), via: 'none' };
	const of = (org: OrgRow | undefined, via: EventVia, named: string | null): EventCommunity =>
		org
			? { orgId: String(org.id), namedOrgId: named ?? String(org.id), orgName: org.name ?? null, orgAccount: org.stripe_connect_account_id ?? null, mode: modeOfOrg(org, isStripeLiveMode()), via }
			: { ...platform, namedOrgId: named, via };
	const orgWhere = async (filter: Record<string, unknown>): Promise<OrgRow | undefined> =>
		((await directus.request(readItems('hoa_organizations', { filter: filter as any, fields: ORG_FIELDS as any, limit: 1 }))) as unknown as OrgRow[])?.[0];

	const object = ev.data.object as { id?: string; object?: string; metadata?: Record<string, string> | null };
	let named: string | null = null;
	let via: EventVia = 'none';
	// A dispute carries no metadata of ours: its community is its payment's.
	if (ev.type.startsWith('charge.dispute.')) {
		const tx = await transactionOfDispute(directus, ev.data.object as Stripe.Dispute, ['organization']);
		named = tx ? idOf(tx.organization) : null;
		if (named) via = 'transaction';
	} else if (ev.type.startsWith('payment_intent.') || ev.type.startsWith('charge.')) {
		const md = object.metadata ?? {};
		if (md.kind === 'ai_credits') return platform;
		if (md.organization_id) {
			named = md.organization_id;
			via = 'metadata';
		}
	}
	if (named) return of(await orgWhere({ id: { _eq: named } }), via, named);

	// Every owner payment is a direct charge (D-1): its events come from the
	// community's connected account, which names the community when the
	// object does not (a dispute before its payment is booked, a refund).
	const account = ev.type === 'account.updated' ? object.id : (ev.account ?? undefined);
	if (account) {
		const org = await orgWhere({ stripe_connect_account_id: { _eq: account } });
		if (org) return of(org, 'account', null);
		return { ...platform, via: 'account' };
	}
	return platform;
}
