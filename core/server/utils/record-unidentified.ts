/**
 * Money nobody can name (docs/spec-payments-desk.md §18.1, D-39; package 4.8),
 * beside record-offline.ts and its booking, which it leaves alone:
 *
 * - `recordUnidentified`: one succeeded offline `payment_transactions` row with
 *   `unidentified: true`, no household and NO allocations. The record route and
 *   a bank row's Record as Unidentified both call it.
 * - `assignPayment`: the household is named. Interest to the day the money was
 *   received is posted first, as for a new offline record (spec §19.3). The lines
 *   (the recorder's, or the apply order) are booked dated the day the money was received, the charges
 *   settled, and the row gets `member`, `unit`, `unidentified: false`,
 *   `assigned_at` and `assigned_by` in one update.
 *
 * Both answer a replay of `clientKey` as the first. The lines are written
 * before the row is updated, and the first carries the key `assign:<tx>`: two
 * people assigning at once cannot both book, and a run that stopped after the
 * lines is finished by asking again for the same household.
 *
 * The callers gate first (who may record, the module, the QuickBooks lock).
 */
import type { H3Event } from "h3";
import { createItems, readItems, updateItem } from "@directus/sdk";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { createAs } from "#core/server/utils/create-as";
import { orgMembersSpec } from "#core/server/utils/money-approvals";
import { offlineReadSpecs } from "#core/server/utils/record-offline";
import { interestForRecord } from "#core/server/utils/interest-to-date";
import { takeBackInterest } from "#core/server/utils/interest-back";
import { operatingFundId } from "#core/server/utils/funds";
import {
  allocationRows,
  allocationsByFund,
  applyChargeUpdates,
  asApplyOrder,
  asLine,
  receivablesFieldsOn,
  toAllocCharge,
  STORED_ALLOC_FIELDS,
  type StoredRow,
} from "#core/server/utils/allocations";
import { buildPaymentAssignedEntry, buildUnidentifiedPaymentEntry } from "#core/shared/ledger/entries";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { ALLOCATION_MARK } from "#core/shared/funds/backfill";
import { pinnedLeftUnpaid, type AllocLine, type AllocPick } from "#core/shared/funds/allocate";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { UNIDENTIFIED_MARK, alreadyAssignedWords, assignPlan, isUnidentified } from "#core/shared/money/unidentified";
import { isClientKey, methodOf, offlineIntentId, validateOfflinePayment } from "#core/shared/receivables/record";
import { canAddToDeposit } from "#core/shared/receivables/deposits";
import { memberUnitIds, oneUnit, soleHome, type UnitLink } from "#core/shared/money/unit-money";

const NOTES_MAX = 1000;
const CLOSED = ["paid", "canceled", "draft"];

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });
const conflict = (statusMessage: string) => createError({ statusCode: 409, statusMessage });
const latestToday = (now = Date.now()) => new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);
const metadataOf = (raw: unknown): Record<string, unknown> => {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) ?? {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
};
const fullName = (m: unknown): string | null => {
  const x = (m && typeof m === "object" ? m : {}) as { first_name?: string | null; last_name?: string | null };
  return [x.first_name, x.last_name].filter(Boolean).join(" ").trim() || null;
};

// ── Record ─────────────────────────────────────────────────────────────────

/** What `recordUnidentified` reads, for the caller's own batch. */
export function unidentifiedReadSpecs(orgId: string, input: { clientKey?: unknown; depositId?: string | null }): Record<string, any> {
  const intentId = isClientKey(input.clientKey) ? offlineIntentId(String(input.clientKey)) : null;
  const specs: Record<string, any> = {
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", fields: ["id", "name"], filter: { id: { _eq: orgId } }, limit: 1 },
  };
  if (intentId) {
    specs.prior = {
      collection: "payment_transactions",
      fields: ["id", "amount", "unidentified", "assigned_at", "deposit"],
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

export interface UnidentifiedBody {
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

const unnamedAnswer = (transactionId: string | null, replayed: boolean, extra: Record<string, unknown> = {}) => ({
  recordedPayment: true,
  replayed,
  unidentified: true,
  transactionId,
  allocations: [] as Array<{ fund: string; amount: number }>,
  credit: 0,
  paidChargeIds: [] as string[],
  ...extra,
});

/** The first answer for a key already used, or a refusal when it was used for something else. */
function replayUnidentified(prior: any, amountCents: number) {
  // Still unnamed, or unnamed once and assigned since: the same payment.
  if (!(isUnidentified(prior) || prior.assigned_at) || cents(prior.amount) !== amountCents) {
    throw conflict("That payment key was already used for a different payment. Reopen the form and try again.");
  }
  return unnamedAnswer(String(prior.id), true);
}

export async function recordUnidentified(
  event: H3Event,
  input: {
    orgId: string;
    user: unknown;
    /** The batch read with `unidentifiedReadSpecs`. */
    read: Record<string, any[]>;
    body: UnidentifiedBody;
    /** As recordOffline's: makes the deposit just before the transaction. */
    depositFor?: () => Promise<string>;
    /** As recordOffline's: a bank row's replay key (4.12), and the answer when another payment holds it. */
    dedupeKey?: string | null;
    onTaken?: () => never;
  },
) {
  const { orgId, read, body } = input;
  const empty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);
  if (!empty(body.memberId) || !empty(body.unit) || !empty(body.lines)) {
    throw bad("A payment nobody can name has no household, home or lines.");
  }
  if (!receivablesFieldsOn()) throw conflict("This community cannot keep unnamed payments yet. Pick the household that paid.");
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey) : null;
  if (!clientKey) throw bad("clientKey must be a UUID");
  const intentId = offlineIntentId(clientKey);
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
  const depositId = empty(body.depositId) ? null : String(body.depositId);

  const prior = read.prior?.[0];
  if (prior) return replayUnidentified(prior, amountCents);

  if (depositId) {
    const deposit = read.deposit?.[0];
    if (!deposit) throw createError({ statusCode: 404, statusMessage: "No such deposit in this community." });
    if (!canAddToDeposit(deposit)) throw conflict("That deposit is closed. Pick the open one, or none.");
  }

  const directus = getTypedDirectus();
  const actor = await ledgerActorFor(orgId, (input.user ?? {}) as Record<string, any>);
  const intoDeposit = input.depositFor ? await input.depositFor() : depositId;

  let transaction: { id?: string };
  try {
    transaction = await createAs<{ id?: string }>(
      "payment_transactions",
      {
        organization: orgId,
        member: null,
        unit: null,
        unidentified: true,
        metadata: { [UNIDENTIFIED_MARK]: "1" },
        amount: fromCents(amountCents),
        currency: "usd",
        status: "succeeded",
        description: "Offline payment — not named yet",
        stripe_payment_intent_id: intentId,
        ...(input.dedupeKey ? { dedupe_key: input.dedupeKey } : {}),
        method,
        reference,
        received_on: receivedOn,
        deposit: intoDeposit,
        recorded_by: actor.userId,
        notes,
      },
      actor.userId,
      { client: directus },
    );
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    const [again] = ((await directus.request(
      readItems("payment_transactions" as never, {
        filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intentId } },
        fields: ["id", "amount", "unidentified", "assigned_at"],
        limit: 1,
      } as any),
    )) ?? []) as any[];
    if (!again && input.dedupeKey && input.onTaken) input.onTaken();
    if (!again) throw conflict("That payment key was already used. Reopen the form and try again.");
    return replayUnidentified(again, amountCents);
  }
  const transactionId = transaction?.id ? String(transaction.id) : null;

  let recorded = false;
  let recordError: string | null = null;
  const entry = buildUnidentifiedPaymentEntry({
    organizationId: orgId,
    organizationName: read.org?.[0]?.name ?? null,
    payment: { transactionId, amount: fromCents(amountCents), method, reference, receivedOn, deposit: intoDeposit },
    actor,
    occurredAt: new Date().toISOString(),
  });
  if (entry) {
    try {
      await writeAuditEntry(entry);
      recorded = true;
    } catch (e: any) {
      console.error("[record-unidentified] audit write failed:", e);
      recordError = e?.message || "The payment was saved but could not be recorded in the ledger.";
    }
  }
  return unnamedAnswer(transactionId, false, { recorded, recordError, summary: entry?.summary ?? null });
}

// ── Assign ─────────────────────────────────────────────────────────────────

/** A line's dollars in cents: positive, at most two decimals; else null. */
function lineCents(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const c = Math.round(n * 100);
  return Math.abs(c - n * 100) < 1e-6 ? c : null;
}

/** What `assignPayment` reads: the record route's household specs, the payment and its lines. */
export function assignReadSpecs(orgId: string, input: { transactionId: string; memberId: string; lines?: unknown }): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...offlineReadSpecs(orgId, { memberId: input.memberId, lines: input.lines }),
    payment: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "amount", "member", "unit", "method", "reference", "received_on", "date_created", "stripe_payment_intent_id",
        "metadata", "unidentified", "assigned_at", "assigned_by.first_name", "assigned_by.last_name",
      ],
      filter: { ...org, id: { _eq: input.transactionId } },
      limit: 1,
    },
    paymentLines: { collection: "payment_allocations", fields: [...STORED_ALLOC_FIELDS, "member"], filter: { ...org, transaction: { _eq: input.transactionId } }, limit: -1 },
  };
}

export async function assignPayment(
  event: H3Event,
  input: {
    orgId: string;
    transactionId: string;
    user: unknown;
    /** The batch read with `assignReadSpecs`. */
    read: Record<string, any[]>;
    body: { memberId?: unknown; unit?: unknown; lines?: unknown; clientKey?: unknown };
  },
) {
  const { orgId, transactionId, read, body } = input;
  const memberId = String(body.memberId ?? "").trim();
  if (!memberId) throw bad("Pick the household that paid.");
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey).toLowerCase() : null;
  if (!clientKey) throw bad("clientKey must be a UUID");
  if (body.lines != null && !Array.isArray(body.lines)) throw bad("lines must be a list");

  const payment = read.payment?.[0];
  if (!payment) throw createError({ statusCode: 404, statusMessage: "No such payment in this community." });
  const member = (read.members ?? []).find((m) => String(m.id) === memberId);
  const nameOfMember = (id: string | null) => fullName((read.members ?? []).find((m) => String(m.id) === id));
  const stored = (read.paymentLines ?? []) as Array<StoredRow & { member?: unknown }>;
  const booked = stored.filter((r) => r.kind === "payment" || r.kind === "credit");

  if (!isUnidentified(payment)) {
    // The same request again: what it booked.
    if (metadataOf(payment.metadata).assign_key === clientKey && idOf(payment.member) === memberId) {
      // The first request may have stopped before this; it adds nothing twice.
      await takeBackInterest({
        orgId, transactionId, memberId, receivedOn: String(payment.received_on ?? payment.date_created ?? "").slice(0, 10),
        order: asApplyOrder(read.org?.[0]?.allocation_order), recordedBy: String((input.user as { id?: unknown } | null)?.id ?? "") || null,
      });
      return assigned(transactionId, booked.map(asLine), true);
    }
    if (!payment.assigned_at) throw conflict("This payment already has a name.");
    throw conflict(alreadyAssignedWords(fullName(payment.assigned_by), nameOfMember(idOf(payment.member))));
  }
  if (payment.status !== "succeeded") throw conflict("This payment was taken back, so there is nothing to assign.");
  if (!member) throw createError({ statusCode: 404, statusMessage: "No such household in this community." });

  const links = (read.links ?? []) as UnitLink[];
  const forUnit = body.unit == null || body.unit === "" ? null : String(body.unit);
  if (forUnit && !memberUnitIds(links, memberId).includes(forUnit)) {
    throw createError({ statusCode: 422, statusMessage: "That household is not an owner of that home." });
  }
  const elsewhere = (c: any) => !!forUnit && !!idOf(c.unit) && idOf(c.unit) !== forUnit;

  const amountCents = cents(payment.amount);
  const receivedOn = String(payment.received_on ?? payment.date_created ?? "").slice(0, 10);
  let rows = (read.charges ?? []) as any[];
  let byId = new Map(rows.map((c) => [String(c.id), c]));
  const order = asApplyOrder(read.org?.[0]?.allocation_order);
  const directus = getTypedDirectus();
  const fundId = await operatingFundId(orgId, directus);

  let lines: AllocLine[];
  if (booked.length) {
    // A run that wrote the lines and stopped: finish it for the same household only.
    const whose = idOf(booked[0]!.member);
    if (whose !== memberId) throw conflict(alreadyAssignedWords(null, nameOfMember(whose)));
    lines = booked.map(asLine);
  } else {
    // Posted first, so the money is split over it (spec-payments-desk §19.3).
    const owed = await interestForRecord(orgId, memberId, receivedOn, rows, body.lines);
    rows = owed.charges;
    byId = new Map(rows.map((c) => [String(c.id), c]));
    let picks: AllocPick[] | null = null;
    let charges: any[];
    if (Array.isArray(owed.picks)) {
      picks = [];
      for (const l of owed.picks as any[]) {
        const id = String(l?.chargeId ?? "");
        const c = byId.get(id);
        if (!id || !c) throw createError({ statusCode: 404, statusMessage: "One of those charges is not this household's in this community." });
        const title = c.title ?? "That charge";
        if (c.status === "canceled") throw conflict(`“${title}” was canceled, so nothing can be paid on it.`);
        if (c.status === "paid" || toAllocCharge(c).remainingCents <= 0) throw conflict(`“${title}” is already paid.`);
        if (elsewhere(c)) throw conflict(`“${title}” is billed to another home.`);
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
    } else {
      charges = rows.filter((c) => !CLOSED.includes(String(c.status)) && !elsewhere(c));
    }
    const plan = assignPlan({ amountCents, charges: charges.map(toAllocCharge), picks, order, operatingFundId: fundId });
    if (plan.errors.length) throw bad(plan.errors[0]!);
    lines = plan.lines;

    const [first, ...rest] = allocationRows(lines, { orgId, transactionId, memberId, date: receivedOn }, true);
    try {
      await directus.request(createItems("payment_allocations" as never, [{ ...first, dedupe_key: `assign:${transactionId}` }, ...rest] as any));
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
      // Someone else's lines landed first; theirs is the assignment.
      const [theirs] = ((await directus.request(
        readItems("payment_allocations" as never, {
          filter: { organization: { _eq: orgId }, transaction: { _eq: transactionId } },
          fields: ["member"],
          limit: 1,
        } as any),
      )) ?? []) as Array<{ member?: unknown }>;
      throw conflict(alreadyAssignedWords(null, nameOfMember(idOf(theirs?.member))));
    }
  }

  const { paidChargeIds, excessLines } = await applyChargeUpdates(directus, orgId, lines, {
    trim: { ctx: { orgId, transactionId, memberId, date: receivedOn }, operatingFundId: fundId },
  });
  const all = [...lines, ...excessLines];

  const paidIds = [...new Set(lines.map((l) => l.chargeId).filter((x): x is string => !!x))];
  const titles = paidIds.map((id) => String(byId.get(id)?.title ?? "charge"));
  const unit = forUnit ?? (paidIds.length ? oneUnit(paidIds.map((id) => byId.get(id)?.unit)) : soleHome(links, memberId, receivedOn));
  const what = titles.length === 0 ? "credit" : titles.length === 1 ? titles[0]! : titles.length === 2 ? `${titles[0]} and ${titles[1]}` : `${titles.length} charges`;
  const actor = await ledgerActorFor(orgId, (input.user ?? {}) as Record<string, any>);
  const now = new Date().toISOString();

  await directus.request(
    updateItem("payment_transactions" as never, transactionId, {
      member: memberId,
      unit,
      unidentified: false,
      assigned_at: now,
      assigned_by: actor.userId,
      payment_request: paidIds[0] ?? null,
      description: `Offline payment — ${what}`,
      metadata: { [ALLOCATION_MARK]: "1", assign_key: clientKey, ...(paidIds.length > 1 ? { charge_ids: paidIds.join(",") } : {}) },
    } as never),
  );

  if (paidChargeIds.length) {
    const origin = await safeRequestOrigin(event).catch(() => null);
    for (const id of paidChargeIds) await closeWaiversOfPaidCharge(orgId, id, origin);
  }

  // Money received before interest already posted: the days after are taken back as a credit.
  const interestBackCents = await takeBackInterest({ orgId, transactionId, memberId, receivedOn, order, recordedBy: actor.userId });

  const creditCents = all.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
  let recorded = false;
  let recordError: string | null = null;
  const entry = buildPaymentAssignedEntry({
    organizationId: orgId,
    organizationName: read.org?.[0]?.name ?? null,
    payment: {
      transactionId,
      memberId,
      memberName: fullName(member),
      amount: fromCents(amountCents),
      method: methodOf(payment),
      reference: payment.reference ?? null,
      receivedOn,
      description: titles.length ? what : null,
    },
    actor,
    occurredAt: now,
  });
  if (entry) {
    try {
      await writeAuditEntry({ ...entry, payload: { ...entry.payload, allocations: allocationsByFund(all), credit: creditCents / 100, ...(interestBackCents ? { interestBack: interestBackCents / 100 } : {}) } });
      recorded = true;
    } catch (e: any) {
      console.error("[record-unidentified] audit write failed:", e);
      recordError = e?.message || "The payment was assigned but could not be recorded in the ledger.";
    }
  }

  await notifyPaymentReceived(directus, {
    organizationId: orgId,
    memberId,
    amount: fromCents(amountCents),
    currency: "usd",
    label: titles.length ? what : null,
    lines: all,
    transactionId,
  });

  return { ...assigned(transactionId, all, false), paidChargeIds, ...(interestBackCents ? { interestBack: fromCents(interestBackCents) } : {}), recorded, recordError, summary: entry?.summary ?? null };
}

function assigned(transactionId: string, lines: AllocLine[], replayed: boolean) {
  return {
    assigned: true,
    replayed,
    transactionId,
    allocations: allocationsByFund(lines),
    credit: fromCents(lines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0)),
    paidChargeIds: [] as string[],
  };
}
