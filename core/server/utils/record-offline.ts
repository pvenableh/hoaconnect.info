/**
 * The one place an offline payment is recorded (docs/spec-payments-desk.md §15,
 * package 4.5b): `POST /api/org/payments/record` and a bank row's Record as
 * Payment both call it, so they book the same way. The callers gate first; this
 * checks what was entered and books:
 *
 * - One member per payment (Decided 7). Every charge it pays is this
 *   community's and this member's, and not canceled.
 * - No `lines`: the amount goes across the member's open charges in the
 *   community's apply order (allocatePayment). With `lines`
 *   (`[{ chargeId, amount }]`): the recorder's split, re-checked here
 *   (allocateExplicit, Decided 8). Whatever is left over is the member's credit.
 * - `unit` is the recorder's "For" choice (spec-payments-desk §17.2): a home
 *   the household is or was linked to. The money then goes to that home's
 *   charges only. Without it the payment takes the one home of its lines (a
 *   pure credit: the household's only home), else none.
 * - `clientKey` is a UUID the sheet made when it opened. The transaction's
 *   `stripe_payment_intent_id` is `offline_<clientKey>`: a replay of the same
 *   key books nothing and returns the first payment. If the first request wrote
 *   the transaction and failed before its allocations, the retry finishes that
 *   booking (completeBooking).
 * - Allocations are dated by the day received, not the day entered.
 *
 * Before the schema (RECEIVABLES_FIELDS=0): the transaction is written without
 * `method`, `reference`, `received_on`, `deposit` and `recorded_by`; the method,
 * reference, day received and recorder go into `notes` instead, and a
 * `depositId` is refused. The ledger entry carries all of it either way.
 *
 * **Board-only.** One payment names one household; see
 * `buildPaymentRecordedEntry` for why that default is not a matter of taste.
 */
import type { H3Event } from "h3";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { readItems } from "@directus/sdk";
import { buildPaymentRecordedEntry } from "#core/shared/ledger/entries";
import {
  ALLOC_CHARGE_FIELDS,
  allocateTransaction,
  completeBooking,
  allocationsByFund,
  asApplyOrder,
  receivablesFieldsOn,
  toAllocCharge,
} from "#core/server/utils/allocations";
import { operatingFundId } from "#core/server/utils/funds";
import { createAs } from "#core/server/utils/create-as";
import { interestForRecord } from "#core/server/utils/interest-to-date";
import { takeBackInterest } from "#core/server/utils/interest-back";
import { orgMembersSpec } from "#core/server/utils/money-approvals";
import { allocateExplicit, allocatePayment, pinnedLeftUnpaid, type AllocLine, type AllocPick } from "#core/shared/funds/allocate";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { ALLOCATION_MARK, BACKFILL_TX_FIELDS } from "#core/shared/funds/backfill";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { METHOD_LABELS, isClientKey, offlineIntentId, validateOfflinePayment } from "#core/shared/receivables/record";
import { canAddToDeposit } from "#core/shared/receivables/deposits";
import { memberUnitIds, oneUnit, soleHome, type UnitLink } from "#core/shared/money/unit-money";

type Client = { request: (cmd: any) => Promise<any> };

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** Statuses that owe nothing to an apply-order split. */
const CLOSED = ["paid", "canceled", "draft"];
const NOTES_MAX = 1000;

/**
 * The latest calendar day anywhere: a recorder in UTC+14 may enter today's
 * date before UTC reaches it. Only a day after that reads as the future.
 */
const latestToday = (now = Date.now()) => new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);

/** A line's dollars in cents: positive, at most two decimals; else null. */
function lineCents(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const c = Math.round(n * 100);
  return Math.abs(c - n * 100) < 1e-6 ? c : null;
}

const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });

/**
 * The first answer for a key already booked: the transaction and what its
 * allocations put where. A key reused for a different member or amount is
 * refused, never read as the same payment.
 *
 * With `unfinished` the caller asks to know instead whether the booking is
 * complete: null when the transaction has no `payment`/`credit` rows (an
 * earlier request wrote it and failed before its allocations), and the caller
 * finishes it with `completeBooking` (review finding 6).
 */
async function replayOf(directus: Client, orgId: string, prior: any, memberId: string, amountCents: number, unfinished = false) {
  if (idOf(prior.member) !== memberId || cents(prior.amount) !== amountCents) {
    throw createError({ statusCode: 409, statusMessage: "That payment key was already used for a different payment. Reopen the form and try again." });
  }
  const rows = ((await directus.request(
    readItems("payment_allocations" as never, {
      filter: { transaction: { _eq: String(prior.id) }, organization: { _eq: orgId }, kind: { _in: ["payment", "credit"] } },
      fields: ["kind", "amount", "payment_request", "fund"],
      limit: -1,
    } as any),
  )) ?? []) as Array<{ kind: AllocLine["kind"]; amount: unknown; payment_request?: unknown; fund: unknown }>;
  if (unfinished && !rows.length) return null;
  const lines: AllocLine[] = rows.map((r) => ({ kind: r.kind, chargeId: idOf(r.payment_request), fundId: String(idOf(r.fund)), amountCents: cents(r.amount) }));
  const creditCents = lines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
  return {
    recordedPayment: true,
    replayed: true,
    transactionId: String(prior.id),
    allocations: allocationsByFund(lines),
    credit: fromCents(creditCents),
    paidChargeIds: [] as string[],
    recorded: null,
    recordError: null,
    summary: null,
  };
}

/** "March dues", "March dues and Roof assessment", "3 charges"; null for credit only. */
function describeCharges(titles: string[]): string | null {
  if (!titles.length) return null;
  if (titles.length === 1) return titles[0]!;
  if (titles.length === 2) return `${titles[0]} and ${titles[1]}`;
  return `${titles.length} charges`;
}


/** What `recordOffline` reads, for the caller's own batch (Directus reads queue, so one batch). */
export function offlineReadSpecs(
  orgId: string,
  input: { memberId: string; lines?: unknown; clientKey?: unknown; depositId?: string | null },
): Record<string, any> {
  const { memberId } = input;
  // An `interest:` key is a line not posted yet (interestForRecord), not a charge id.
  const pickedIds = Array.isArray(input.lines) ? input.lines.map((l: any) => String(l?.chargeId ?? "")).filter((id) => !id.startsWith("interest:")) : [];
  const intentId = isClientKey(input.clientKey) ? offlineIntentId(String(input.clientKey)) : null;
  const specs: Record<string, any> = {
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", fields: ["id", "name", "allocation_order"], filter: { id: { _eq: orgId } }, limit: 1 },
  };
  if (memberId) {
    const open: Record<string, unknown> = { status: { _nin: CLOSED } };
    specs.charges = {
      collection: "payment_requests",
      fields: [...ALLOC_CHARGE_FIELDS, "title", "member", "unit"],
      filter: {
        organization: { _eq: orgId },
        member: { _eq: memberId },
        ...(pickedIds.filter(Boolean).length ? { _or: [open, { id: { _in: pickedIds.filter(Boolean) } }] } : open),
      },
      limit: -1,
    };
    specs.links = {
      collection: "hoa_member_units",
      fields: ["member_id", "unit_id", "start_date", "end_date", "member_type", "status"],
      filter: { member_id: { _eq: memberId } },
      limit: -1,
    };
  }
  if (intentId) {
    specs.prior = {
      collection: "payment_transactions",
      fields: [...BACKFILL_TX_FIELDS],
      filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intentId } },
      limit: 1,
    };
  }
  if (input.depositId && receivablesFieldsOn()) {
    specs.deposit = {
      collection: "payment_deposits",
      fields: ["id", "status"],
      filter: { id: { _eq: input.depositId }, organization: { _eq: orgId } },
      limit: 1,
    };
  }
  return specs;
}

export interface OfflineBody {
  memberId?: unknown;
  clientKey?: unknown;
  amount?: unknown;
  method?: unknown;
  receivedOn?: unknown;
  reference?: unknown;
  notes?: unknown;
  lines?: unknown;
  unit?: unknown;
  depositId?: unknown;
}

export interface RecordOfflineInput {
  orgId: string;
  /** The session's user. */
  user: unknown;
  /** The batch read with `offlineReadSpecs`. */
  read: Record<string, any[]>;
  body: OfflineBody;
  /**
   * Makes (or finds) the deposit a new transaction goes into, called once
   * everything entered has passed and just before it is written. A replay does
   * not call it.
   */
  depositFor?: () => Promise<string>;
  /**
   * The payment's unique replay key beyond its client key (4.12): a bank row's
   * (`bank_row:<row>:<n>`). A second payment with it is refused by the
   * database, and `onTaken` answers.
   */
  dedupeKey?: string | null;
  onTaken?: () => never;
}

export async function recordOffline(event: H3Event, input: RecordOfflineInput) {
  const { orgId, read, body } = input;
  const memberId = String(body.memberId ?? "").trim();
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey) : null;
  const intentId = clientKey ? offlineIntentId(clientKey) : null;
  const depositId = body.depositId == null || body.depositId === "" ? null : String(body.depositId);
  const fieldsOn = receivablesFieldsOn();
  const rawLines = body.lines;
  if (rawLines != null && !Array.isArray(rawLines)) throw bad("lines must be a list");

  // ── What was entered ──────────────────────────────────────────────────────
  if (!memberId) throw bad("Pick the household that paid.");
  if (!clientKey || !intentId) throw bad("clientKey must be a UUID");
  const checked = validateOfflinePayment({
    amount: body.amount,
    method: body.method,
    receivedOn: body.receivedOn,
    reference: body.reference,
    today: latestToday(),
  });
  if (checked.ok === false) throw bad(checked.error);
  const { amountCents, method, receivedOn, reference } = checked;
  if (body.notes != null && typeof body.notes !== "string") throw bad("notes must be text");
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, NOTES_MAX) || null : null;

  const member = (read.members ?? []).find((m) => String(m.id) === memberId);
  if (!member) throw createError({ statusCode: 404, statusMessage: "No such household in this community." });

  const links = (read.links ?? []) as UnitLink[];
  const forUnit = body.unit == null || body.unit === "" ? null : String(body.unit);
  if (forUnit && !memberUnitIds(links, memberId).includes(forUnit)) {
    throw createError({ statusCode: 422, statusMessage: "That household is not an owner of that home." });
  }
  /** Billed on another home than the "For" choice. */
  const elsewhere = (c: any) => !!forUnit && !!idOf(c.unit) && idOf(c.unit) !== forUnit;

  const directus = getTypedDirectus();

  // ── A replayed key: the first answer, nothing booked ──────────────────────
  // Unless the first request wrote the transaction and failed before its
  // allocations: then this request finishes that booking, below.
  const prior = read.prior?.[0];
  if (prior) {
    const answer = await replayOf(directus, orgId, prior, memberId, amountCents, true);
    if (answer) {
      // The first request may have stopped before this; it adds nothing twice.
      await takeBackInterest({
        orgId, transactionId: String(prior.id), memberId, receivedOn,
        order: asApplyOrder(read.org?.[0]?.allocation_order),
        recordedBy: String((input.user as { id?: unknown } | null)?.id ?? "") || null,
      });
      return answer;
    }
  }

  if (depositId) {
    if (!fieldsOn) throw createError({ statusCode: 409, statusMessage: "Deposits are not set up in this community yet. Record the payment without one." });
    const deposit = read.deposit?.[0];
    if (!deposit) throw createError({ statusCode: 404, statusMessage: "No such deposit in this community." });
    if (!canAddToDeposit(deposit)) throw createError({ statusCode: 409, statusMessage: "That deposit is closed. Pick the open one, or none." });
  }

  // ── The split ─────────────────────────────────────────────────────────────
  // Interest to the day received is posted first, so the money is split over it (spec-payments-desk §19.3).
  const owed = await interestForRecord(orgId, memberId, receivedOn, (read.charges ?? []) as any[], rawLines);
  const rows = owed.charges;
  const byId = new Map(rows.map((c) => [String(c.id), c]));
  const order = asApplyOrder(read.org?.[0]?.allocation_order);
  const fundId = await operatingFundId(orgId, directus);

  let split: { lines: AllocLine[]; creditCents: number };
  let charges: any[];
  if (Array.isArray(rawLines)) {
    const picks: AllocPick[] = [];
    for (const l of owed.picks as any[]) {
      const id = String(l?.chargeId ?? "");
      const c = byId.get(id);
      // Through the org and member filter: another community's charge, or
      // another household's, is not there.
      if (!id || !c) throw createError({ statusCode: 404, statusMessage: "One of those charges is not this household's in this community." });
      if (c.status === "canceled") {
        throw createError({ statusCode: 409, statusMessage: `“${c.title ?? "That charge"}” was canceled, so nothing can be paid on it.` });
      }
      if (c.status === "paid" || toAllocCharge(c).remainingCents <= 0) {
        throw createError({ statusCode: 409, statusMessage: `“${c.title ?? "That charge"}” is already paid.` });
      }
      if (elsewhere(c)) throw createError({ statusCode: 409, statusMessage: `“${c.title ?? "That charge"}” is billed to another home.` });
      const pc = lineCents(l?.amount);
      if (pc == null) throw bad(`Enter an amount more than zero for “${c.title ?? "that charge"}”.`);
      picks.push({ chargeId: id, cents: pc });
    }
    // The community's order pins interest, late fees and costs: a split may not skip them (4.6).
    const skipped = pinnedLeftUnpaid(amountCents, picks, rows.filter((c) => !CLOSED.includes(String(c.status)) && !elsewhere(c)).map(toAllocCharge), order);
    if (skipped) {
      const skippedTitle = byId.get(skipped)?.title ?? "that charge";
      throw bad(`Interest, late fees and collection costs are paid first in this community. Pay “${skippedTitle}” in full first, or let the split follow the order.`);
    }
    charges = picks.map((p) => byId.get(p.chargeId)!);
    const out = allocateExplicit({ amountCents, picks, charges: charges.map(toAllocCharge), operatingFundId: fundId });
    if (out.errors.length) throw bad(out.errors[0]!);
    split = out;
  } else {
    charges = rows.filter((c) => !CLOSED.includes(String(c.status)) && !elsewhere(c));
    split = allocatePayment({ amountCents, charges: charges.map(toAllocCharge), order, operatingFundId: fundId });
  }
  const paidIds = split.lines.map((l) => l.chargeId).filter((x): x is string => !!x);
  const titles = paidIds.map((id) => String(byId.get(id)?.title ?? "charge"));

  // The home the payment is for: the choice, else the one its lines pay; a
  // payment that is all credit takes the household's only home.
  const unit = forUnit ?? (paidIds.length ? oneUnit(paidIds.map((id) => byId.get(id)?.unit)) : soleHome(links, memberId, receivedOn));

  const user: any = input.user ?? {};
  const actor = await ledgerActorFor(orgId, user);
  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ").trim() || null;
  const words = `${reference ? `${METHOD_LABELS[method]} ${reference}` : METHOD_LABELS[method]}, received ${receivedOn}`;

  // ── The transaction ───────────────────────────────────────────────────────
  // `stripe_payment_intent_id` is UNIQUE on the instance: a second request
  // with this key racing the first is refused here and answered as the first.
  let transaction: { id?: string };
  let depositUsed: string | null = depositId;
  let finished: Awaited<ReturnType<typeof completeBooking>> | null = null;
  if (prior) {
    // The same request again, for a booking that stopped part way: finish it
    // with this request's split (the charges have not moved since).
    finished = await completeBooking(directus, {
      orgId,
      transactionId: String(prior.id),
      tx: prior,
      lines: split.lines,
      charges,
      order,
      date: receivedOn,
    });
    if (finished.mode !== "booked") return replayOf(directus, orgId, prior, memberId, amountCents);
    transaction = { id: String(prior.id) };
  } else try {
    const intoDeposit = input.depositFor ? await input.depositFor() : depositId;
    depositUsed = intoDeposit;
    transaction = await createAs<{ id?: string }>(
      "payment_transactions",
      {
        organization: orgId,
        member: memberId,
        unit,
        // The first charge, as before; every charge it paid is in its allocations.
        payment_request: paidIds[0] ?? null,
        // Marked as booked through allocations: if the allocations below fail,
        // a retry of this key finishes the booking (completeBooking).
        metadata: { [ALLOCATION_MARK]: "1", ...(paidIds.length > 1 ? { charge_ids: paidIds.join(",") } : {}) },
        amount: fromCents(amountCents),
        currency: "usd",
        status: "succeeded",
        description: `Offline payment — ${describeCharges(titles) ?? "credit"}`,
        stripe_payment_intent_id: intentId,
        ...(input.dedupeKey ? { dedupe_key: input.dedupeKey } : {}),
        ...(fieldsOn
          ? { method, reference, received_on: receivedOn, deposit: intoDeposit, recorded_by: actor.userId, notes }
          : { notes: [`${words}. Recorded by ${actor.name}.`, notes].filter(Boolean).join("\n") }),
      },
      actor.userId,
      { client: directus },
    );
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    const again = ((await directus.request(
      readItems("payment_transactions" as never, {
        filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intentId } },
        fields: ["id", "member", "amount", "status"],
        limit: 1,
      } as any),
    )) ?? []) as any[];
    // Not this key's: another person's payment took the row's key.
    if (!again[0] && input.dedupeKey && input.onTaken) input.onTaken();
    if (!again[0]) throw createError({ statusCode: 409, statusMessage: "That payment key was already used. Reopen the form and try again." });
    return replayOf(directus, orgId, again[0], memberId, amountCents);
  }
  const transactionId = transaction?.id ? String(transaction.id) : null;

  const booked = finished?.mode === "booked"
    ? finished
    : transactionId
    ? await allocateTransaction(directus, {
        orgId,
        transactionId,
        memberId,
        date: receivedOn,
        amountCents,
        chargeIds: charges.map((c) => String(c.id)),
        charges,
        order,
        lines: split.lines,
      })
    : null;

  // A waiver still open on a charge now paid has nothing left to give up (docs/spec-money-approvals.md).
  if (booked?.paidChargeIds.length) {
    const origin = await safeRequestOrigin(event).catch(() => null);
    for (const id of booked.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id, origin);
  }

  // Money received before interest already posted: the days after are taken back as a credit.
  const interestBackCents = transactionId ? await takeBackInterest({ orgId, transactionId, memberId, receivedOn, order, recordedBy: actor.userId }) : 0;

  const entry = buildPaymentRecordedEntry({
    organizationId: orgId,
    organizationName: read.org?.[0]?.name ?? null,
    payment: {
      transactionId,
      memberId,
      memberName,
      amount: fromCents(amountCents),
      currency: "usd",
      // The charges' own titles, as the member reads them.
      description: describeCharges(titles),
      method,
      reference,
      receivedOn,
      deposit: depositUsed,
    },
    status: "succeeded",
    source: "manual",
    // Who recorded it — unlike an online payment, where the actor is the payer.
    actor,
    occurredAt: new Date().toISOString(),
  });

  const lines = booked?.lines ?? [];
  const logged = entry && lines.length
    ? { ...entry, payload: { ...entry.payload, allocations: allocationsByFund(lines), credit: (booked?.creditCents ?? 0) / 100, ...(interestBackCents ? { interestBack: interestBackCents / 100 } : {}) } }
    : entry;

  let recorded = false;
  let recordError: string | null = null;
  if (logged) {
    try {
      await writeAuditEntry(logged);
      recorded = true;
    } catch (e: any) {
      console.error("[record-offline] audit write failed:", e);
      recordError = e?.message || "The payment was saved but could not be recorded in the ledger.";
    }
  }

  // The member's receipt, bell + push — nothing to do if they have no app account.
  await notifyPaymentReceived(directus, {
    organizationId: orgId,
    memberId,
    amount: fromCents(amountCents),
    currency: "usd",
    label: describeCharges(titles),
    lines: booked?.lines ?? null,
    transactionId,
  });

  return {
    recordedPayment: true,
    replayed: false,
    ...(finished ? { finished: true } : {}),
    transactionId,
    allocations: allocationsByFund(lines),
    credit: fromCents(booked?.creditCents ?? split.creditCents),
    paidChargeIds: booked?.paidChargeIds ?? [],
    ...(interestBackCents ? { interestBack: fromCents(interestBackCents) } : {}),
    recorded,
    recordError,
    summary: entry?.summary ?? null,
  };
}
