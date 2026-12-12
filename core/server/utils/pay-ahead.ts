/**
 * Posting the months a pay-ahead payment pays (docs/spec-payments-owner.md
 * §2.9.2), called by the Stripe webhook on `payment_intent.succeeded` just
 * before the payment is booked. Never earlier: an abandoned, declined or
 * failed payment leaves nothing.
 *
 * Each month is found by the billing worker's key (schedule, unit, period, and
 * member for a split schedule) or made, as the worker would make it, with the
 * amount the payment was priced at. A month already posted for this member is
 * paid as it stands; one posted for another member (the unit was sold) is not
 * paid, and that part of the payment becomes the payer's credit. The made rows
 * carry `dedupe_key = dues:<key>`, which the worker writes too, so a resend or
 * a racing worker run makes no second charge.
 */
import { createItem, readItems } from "@directus/sdk";
import { chargeKey, periodLabel, splitsByOwner } from "#core/shared/billing/engine";
import { deskFieldsOn } from "#core/shared/billing/desk-fields";
import { duesDedupeKey, entryKey, payAheadFromMetadata } from "#core/shared/billing/pay-ahead";
import { fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { operatingFundId } from "#core/server/utils/funds";

type Client = { request: (cmd: any) => Promise<any> };

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);

interface ScheduleRow {
  id: string;
  title?: string | null;
  fund?: unknown;
  amount_source?: string | null;
  split_method?: string | null;
  co_owner_split?: string | null;
}

interface ExistingRow {
  id: string;
  member?: unknown;
  unit?: unknown;
  source_id?: string | null;
  period_start?: string | null;
  status?: string | null;
  dedupe_key?: string | null;
}

/** The member's charges for the months, made where missing. Returns their ids (none when the payment pays no month ahead). */
export async function postPayAhead(
  directus: Client,
  input: { orgId: string; memberId: string | null; metadata: unknown; paymentIntentId: string },
): Promise<string[]> {
  const plan = payAheadFromMetadata(input.metadata);
  const memberId = input.memberId;
  if (!plan || !memberId || !input.orgId) return [];
  const scheduleIds = [...new Set(plan.entries.map((e) => e.scheduleId))];
  const starts = [...new Set(plan.entries.map((e) => e.periodStart))];

  const read = async (): Promise<ExistingRow[]> =>
    ((await directus.request(
      readItems("payment_requests" as never, {
        filter: {
          _and: [
            { organization: { _eq: input.orgId } },
            { source: { _eq: "schedule" } },
            { source_id: { _in: scheduleIds } },
            { period_start: { _in: starts } },
            { status: { _neq: "canceled" } },
          ],
        },
        fields: ["id", "member", "unit", "source_id", "period_start", "status", "dedupe_key"],
        limit: -1,
      } as any),
    )) ?? []) as ExistingRow[];

  const [schedules, existing] = await Promise.all([
    directus.request(
      readItems("payment_schedules" as never, {
        filter: { organization: { _eq: input.orgId }, id: { _in: scheduleIds } },
        fields: ["id", "title", "fund", "amount_source", ...(deskFieldsOn() ? ["split_method", "co_owner_split"] : [])],
        limit: -1,
      } as any),
    ) as Promise<ScheduleRow[] | null>,
    read(),
  ]);
  const byId = new Map((schedules ?? []).map((s) => [String(s.id), s]));
  const split = (sid: string) => splitsByOwner(byId.get(sid) ?? {});
  // The worker's key of each existing month, and the row behind it.
  const found = new Map<string, ExistingRow>();
  for (const r of existing) {
    const unit = idOf(r.unit);
    if (!r.source_id || !unit || !r.period_start) continue;
    found.set(chargeKey(r.source_id, unit, r.period_start.slice(0, 7), split(r.source_id) ? idOf(r.member) : null), r);
  }

  let operating: string | null | undefined;
  const ids: string[] = [];
  const dedupe = fundsDedupeKeysOn();
  for (const e of plan.entries) {
    const key = entryKey(e, memberId, split(e.scheduleId));
    const had = found.get(key);
    if (had) {
      // Posted already (by the worker while the bank payment cleared, or by a
      // resend): paid as it stands, if it is the payer's.
      if (idOf(had.member) === memberId) ids.push(String(had.id));
      continue;
    }
    const schedule = byId.get(e.scheduleId);
    if (operating === undefined) operating = await operatingFundId(input.orgId, directus as any).catch(() => null);
    const amount = e.cents / 100;
    const row = {
      status: "active",
      organization: input.orgId,
      member: memberId,
      unit: e.unitId,
      request_type: "monthly_dues",
      title: `${schedule?.title || "Dues"} — ${periodLabel(e.periodStart, e.periodEnd)}`,
      description: null,
      amount,
      due_date: e.periodStart,
      amount_paid: 0,
      amount_remaining: amount,
      period_start: e.periodStart,
      period_end: e.periodEnd,
      source: "schedule",
      source_id: e.scheduleId,
      fund: idOf(schedule?.fund) ?? operating ?? null,
      // No "new bill" notice for it (2.5's posted notices skip it), and the record of why it posted early.
      metadata: { paid_ahead: input.paymentIntentId },
      ...(dedupe ? { dedupe_key: duesDedupeKey(key) } : {}),
    };
    try {
      const created = (await directus.request(createItem("payment_requests" as never, row as never))) as { id?: string } | null;
      if (created?.id) ids.push(String(created.id));
    } catch (err) {
      if (!isRecordNotUnique(err)) throw err;
      // A racing delivery or worker run made it a moment ago: find it.
      const again = (await read()).find((r) => r.dedupe_key === duesDedupeKey(key) || (r.source_id === e.scheduleId && idOf(r.unit) === e.unitId && r.period_start?.slice(0, 10) === e.periodStart));
      if (again && idOf(again.member) === memberId) ids.push(String(again.id));
    }
  }
  return [...new Set(ids)];
}
