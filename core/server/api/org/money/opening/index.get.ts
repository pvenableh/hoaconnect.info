/**
 * GET /api/org/money/opening?orgId= — the opening record (package 4.11,
 * docs/spec-payments-desk.md §21.2): the start date, its state, the
 * statement lines and total, each fund's entered figure and opening now, the
 * line under review now and what can still move, the files, every adjustment
 * (waiting and posted, with who approved) and the `inside` counts. Admins,
 * every board seat (money:read) and the `bookkeeper` grant. One batched read.
 */
import { readFiles } from "@directus/sdk";
import { progressLabel } from "#core/shared/money/approval-rule";
import { readViewOf, normaliseApproval, decisionsByApproval, DECISION_FIELDS, APPROVAL_FIELDS, orgDecisionsFilter } from "#core/server/utils/money-approvals";
import { namesByUser } from "#core/shared/members/display-name";
import {
  adjustedSince, availableToMove, fundOpeningNow, insideWords, isFirstOfMonth, negativeLineWords, openingDocumentLabel, openingPhraseOf, openingPlan,
  refusalWords, statementTotalNow, suggestedStart, underReview,
} from "#core/shared/money/opening";
import { booksOpen, fromWorksheet, householdName, readOpening, requireOpeningRead } from "#core/server/utils/opening";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { paidAheadBatchOf, paidAheadHomes, paidAheadPhrase, paidAheadSummary, batchTotal } from "#core/shared/money/paid-ahead";
import { paidAheadSpecs } from "#core/server/utils/paid-ahead";
import { importSpecs, newestImport } from "#core/server/utils/opening-balances";
import { BALANCE_KEY_PREFIX } from "#core/shared/money/opening-balances";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);
  const org = { organization: { _eq: orgId } };
  const ctx = await readOpening(orgId, {
    approvals: { collection: "money_approvals", filter: { ...org, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: -1 },
    decisions: { collection: "money_approval_decisions", filter: orgDecisionsFilter(orgId, { kind: { _eq: "opening" } }), fields: [...DECISION_FIELDS], limit: -1 },
    charges: { collection: "payment_requests", filter: { ...org, status: { _nin: ["paid", "canceled", "draft"] } }, fields: ["id", "status", "due_date", "request_type"], limit: -1 },
    allocations: { collection: "payment_allocations", filter: { ...org, kind: { _eq: "payment" } }, fields: ["id", "kind", "date", "transaction"], limit: -1 },
    expenses: { collection: "payment_expenses", filter: { ...org, status: { _eq: "paid" } }, fields: ["id", "status", "paid_date", "expense_date"], limit: -1 },
    transfers: { collection: "fund_transfers", filter: { ...org, status: { _eq: "done" } }, fields: ["id", "status", "date"], limit: -1 },
    bankAccounts: { collection: "bank_accounts", filter: org, fields: ["id", "name", "mask"], limit: -1 },
    ...paidAheadSpecs(orgId),
    ...importSpecs(orgId),
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id.id", "unit_id.unit_number", "member_type", "end_date"],
      limit: -1,
    },
  });
  const access = await requireOpeningRead(event, ctx);
  const { read, opening, adjustments, funds } = ctx;
  const today = localIsoDate(orgTimeZone(ctx.org), new Date());
  const open = booksOpen(ctx);
  const startDate = ctx.org?.books_start_date ?? opening?.startDate ?? null;
  const suggested = suggestedStart(today, ctx.org?.fiscal_year_start_month);

  const fundName = new Map(funds.map((f) => [String(f.id), f.name ?? "Fund"]));
  const approvals = new Map((read.approvals ?? []).map((r: any) => [String(r.id), normaliseApproval(r)]));
  const decisions = decisionsByApproval(read.decisions ?? []);
  const seats = seatsOfMembers(ctx.members, orgId);
  const names = namesByUser(ctx.members.filter((m: any) => !!m.user));
  // The statements by the names they were sent with, not "Bank statement 1": one read, only when there are files.
  const fileIds = opening?.fileIds ?? [];
  const fileNames = new Map<string, string>(
    fileIds.length
      ? (
          ((await getTypedDirectus()
            .request(readFiles({ filter: { id: { _in: [...fileIds] } }, fields: ["id", "filename_download", "title"], limit: -1 } as never))
            .catch(() => [])) ?? []) as Array<{ id: string; filename_download?: string | null; title?: string | null }>
        ).map((f) => [String(f.id), String(f.filename_download || f.title || "").trim()])
      : [],
  );

  const lineNow = opening ? underReview(opening, adjustments) : 0;
  const plan =
    opening && !open
      ? openingPlan(
          { startDate: startDate ?? suggested, statementLines: opening.statementLines, fundLines: opening.fundLines, fileIds: opening.fileIds },
          { funds, charges: read.charges ?? [], allocations: read.allocations ?? [], expenses: read.expenses ?? [], transfers: read.transfers ?? [] }
        )
      : null;

  const units = new Map<string, Array<{ id: string; label: string }>>();
  for (const l of read.links ?? []) {
    if (l.member_type && l.member_type !== "owner") continue;
    const id = l.unit_id?.id ?? l.unit_id;
    if (!id) continue;
    const list = units.get(String(l.member_id)) ?? [];
    list.push({ id: String(id), label: l.unit_id?.unit_number ? `Unit ${l.unit_id.unit_number}` : "A home" });
    units.set(String(l.member_id), list);
  }

  // Paid ahead before the start (PB.A): each list is one approval; its lines stay out of the single adjustments.
  const batchOf = new Map<string, ReturnType<typeof paidAheadBatchOf>>();
  for (const a of approvals.values()) {
    const b = paidAheadBatchOf(a.lines);
    if (b) batchOf.set(a.id, b);
  }
  const unitLabel = new Map((read.homeUnits ?? []).map((u: any) => [String(u.id), u.unit_number ? `Unit ${u.unit_number}` : "A home"]));
  const paidAheadLists = [...batchOf.entries()]
    .map(([approvalId, batch]) => {
      const approval = approvals.get(approvalId)!;
      const own = decisions.get(approvalId) ?? [];
      const view = readViewOf(approval, seats, own);
      const lines = adjustments.filter((a) => a.approvalId === approvalId);
      const status = lines.some((l) => l.status === "proposed") ? "proposed" : (lines[0]?.status ?? "proposed");
      return {
        approvalId,
        status,
        hold: batch!.hold,
        // The hold switch: a worksheet's list is the Secretary's too (PB.9c).
        canHold: !!(access.canWrite || (access.canKeep && fromWorksheet(lines))) && !ctx.lead && !ctx.org?.is_demo,
        count: batch!.items.length,
        totalCents: batchTotal(batch!),
        phrase: paidAheadPhrase(batch!.items.length, batchTotal(batch!), startDate),
        requestedBy: approval.requested_by ? (names.get(approval.requested_by) ?? "Someone") : null,
        mine: approval.requested_by === access.userId,
        dateCreated: approval.date_created,
        postedAt: lines.find((l) => l.postedAt)?.postedAt ?? null,
        documentId: lines[0]?.documentId ?? null,
        approval: { id: approvalId, state: view.state, progress: progressLabel(view), approvedBy: own.filter((d) => d.decision === "approve").map((d) => (d.decided_by ? (names.get(d.decided_by) ?? "A board member") : "A former board member")) },
        lines: lines.map((l) => ({
          id: l.id,
          unitId: l.unitId,
          home: l.unitId ? (unitLabel.get(l.unitId) ?? "A home") : "A home",
          household: householdName(ctx.members, l.memberId),
          cents: -l.amountCents,
          reason: l.reason,
          status: l.status,
        })),
      };
    })
    .sort((x, y) => String(y.dateCreated ?? "").localeCompare(String(x.dateCreated ?? "")));
  const postedLists = paidAheadLists.filter((l) => l.status === "posted");
  const households = new Map(ctx.members.map((m: any) => [String(m.id), householdName(ctx.members, String(m.id))]));

  return {
    state: !opening ? "none" : open ? "open" : "draft",
    canWrite: access.canWrite && !ctx.lead && !ctx.org?.is_demo,
    quickbooksLeads: ctx.lead,
    today,
    startDate,
    suggestedStart: suggested,
    note: opening?.note ?? null,
    openedAt: opening?.openedAt ?? null,
    openedBy: opening?.openedBy ? (names.get(opening.openedBy) ?? null) : null,
    statementLines: opening?.statementLines ?? [],
    statementTotalCents: opening ? (open ? statementTotalNow(opening, adjustments) : (plan?.statementTotalCents ?? 0)) : 0,
    files: fileIds.map((id, i) => ({ id, label: fileNames.get(id) || `Bank statement ${i + 1}` })),
    funds: funds.map((f) => ({
      id: String(f.id),
      name: f.name ?? "Fund",
      kind: f.kind ?? null,
      status: f.status ?? "active",
      enteredCents: opening?.fundLines.filter((l) => l.fundId === String(f.id)).reduce((s, l) => s + l.cents, 0) ?? 0,
      openingNowCents: opening ? fundOpeningNow(String(f.id), opening, adjustments) : 0,
    })),
    underReviewOpenedCents: opening ? (open ? opening.underReviewOpeningCents : (plan?.underReviewCents ?? 0)) : 0,
    underReviewCents: open ? lineNow : (plan?.underReviewCents ?? 0),
    availableCents: open && opening ? availableToMove(opening, adjustments) : 0,
    negativeLine: negativeLineWords(open ? lineNow : (plan?.underReviewCents ?? 0)),
    plan: plan
      ? {
          refusals: plan.refusals.map((r) => ({ reason: r.reason, ids: "ids" in r ? r.ids : [], words: refusalWords(r, startDate ?? suggested, fundName) })),
          inside: plan.inside,
          insideWords: insideWords(plan.inside, startDate ?? suggested),
          firstOfMonth: isFirstOfMonth(startDate ?? suggested),
        }
      : null,
    adjustedSince: adjustedSince(adjustments).map((a) => ({ ...a, fund: a.fundId ? (fundName.get(a.fundId) ?? "Fund") : null })),
    paidAhead: {
      lists: paidAheadLists,
      summary: startDate && postedLists.length ? paidAheadSummary(startDate, postedLists.reduce((s, l) => s + l.count, 0), postedLists.reduce((s, l) => s + l.totalCents, 0)) : null,
      defaultDocumentId: opening?.fileIds[0] ?? null,
      homes: access.canWrite && startDate ? paidAheadHomes(read.homeLinks ?? [], read.homeUnits ?? [], households, startDate) : [],
    },
    // Balances on your first day (5.2): its lists, one approval each, and the newest import with balance lines.
    balances: {
      import: access.canWrite && open ? newestImport(read.balanceImports ?? []) : null,
      lists: [...new Set(adjustments.filter((a) => a.clientKey?.startsWith(BALANCE_KEY_PREFIX) && a.approvalId).map((a) => a.approvalId!))].map((approvalId) => {
        const lines = adjustments.filter((a) => a.approvalId === approvalId);
        return {
          approvalId,
          credit: lines.every((l) => l.amountCents < 0),
          homes: new Set(lines.map((l) => l.unitId ?? l.id)).size,
          totalCents: lines.reduce((s, l) => s + Math.abs(l.amountCents + l.feesCents), 0),
          status: lines.some((l) => l.status === "proposed") ? "proposed" : (lines[0]?.status ?? "proposed"),
          postedAt: lines.find((l) => l.postedAt)?.postedAt ?? null,
          progress: (() => {
            const approval = approvals.get(approvalId);
            return approval ? progressLabel(readViewOf(approval, seats, decisions.get(approvalId) ?? [])) : null;
          })(),
          mine: lines.some((l) => l.requestedBy === access.userId),
        };
      }),
    },
    // A paid-ahead list's lines and the first-day list's are shown with their lists, not one by one.
    adjustments: adjustments.filter((a) => !(a.approvalId && batchOf.has(a.approvalId)) && !a.clientKey?.startsWith(BALANCE_KEY_PREFIX)).map((a) => {
      const approval = a.approvalId ? approvals.get(a.approvalId) : null;
      const own = approval ? (decisions.get(approval.id) ?? []) : [];
      const view = approval ? readViewOf(approval, seats, own) : null;
      return {
        id: a.id,
        kind: a.kind,
        status: a.status,
        fundId: a.fundId,
        fund: a.fundId ? (fundName.get(a.fundId) ?? "Fund") : null,
        amountCents: a.amountCents,
        feesCents: a.feesCents,
        memberId: a.memberId,
        household: householdName(ctx.members, a.memberId),
        year: a.year,
        reason: a.reason,
        documentId: a.documentId,
        documentLabel: openingDocumentLabel(a),
        postedAt: a.postedAt,
        dateCreated: a.dateCreated,
        requestedBy: a.requestedBy ? (names.get(a.requestedBy) ?? "Someone") : null,
        mine: a.requestedBy === access.userId,
        phrase: openingPhraseOf(a, { fund: a.fundId ? fundName.get(a.fundId) : null, household: householdName(ctx.members, a.memberId) }),
        approval: approval && view
          ? {
              id: approval.id,
              state: view.state,
              progress: progressLabel(view),
              approvedBy: own.filter((d) => d.decision === "approve").map((d) => (d.decided_by ? (names.get(d.decided_by) ?? "A board member") : "A former board member")),
            }
          : null,
      };
    }),
    bankAccounts: (read.bankAccounts ?? []).map((b: any) => ({ id: String(b.id), name: b.name ?? "Bank account", mask: b.mask ?? null })),
    households: access.canWrite
      ? ctx.members
          .filter((m: any) => m.status === "active")
          .map((m: any) => ({ id: String(m.id), name: householdName(ctx.members, String(m.id)), units: units.get(String(m.id)) ?? [] }))
          .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))
      : [],
  };
});
