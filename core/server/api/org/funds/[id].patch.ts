/**
 * PATCH /api/org/funds/[id] — { orgId, fund: { name?, purpose?, target_amount?,
 * project?, owner_visible?, opening_balance?, opening_balance_date?, sort?,
 * accounting_class?, status?: "closed" } } (docs/spec-funds.md §4). Admins only (Q8).
 *
 * The kind never changes. A closed fund stays closed and is read-only: the
 * spec gives no way back (409), so nothing is deleted and no history changes
 * under a closed fund. Operating cannot be closed (409). Closing is refused
 * while open charges remain on the fund (409) and writes `fund_closed` with
 * what the fund held. A new name must be unique among active funds (409).
 *
 * A fund's opening (`opening_balance`, `opening_balance_date`) is refused once
 * the community's books are open (409: change it through an opening
 * adjustment, docs/spec-payments-desk.md §21.3) and while QuickBooks leads
 * (D-79). Other fields are unchanged.
 *
 * Florida (core/shared/funds/florida.ts, PAYMENT_OPTIONS only): `sirs` (718)
 * and `shares_operating_account` are reserve tags; a 718 special assessment
 * fund keeps its purpose and is not closed with money left until a close-out
 * is recorded (409 `close_out_required`).
 */
import { updateItem } from "@directus/sdk";
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { buildFundClosedEntry } from "#core/shared/ledger/entries";
import { requireOurs } from "#core/server/utils/quickbooks";
import { readFundRules } from "#core/server/utils/fund-rules";
import { needsCloseOut } from "#core/shared/funds/florida";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const OPEN_CHARGE = ["draft", "active", "partially_paid", "overdue"];
const conflict = (message: string) => createError({ statusCode: 409, message });

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const parsed = patchFundBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw fundsBodyError(parsed);
  const { orgId, fund: patch } = parsed.data;
  const closing = patch.status === "closed";

  const read = await readFundRows(orgId, {
    extra: {
      members: orgMembersSpec(orgId),
      ...orgGateSpecs(orgId),
      books: { collection: "hoa_organizations", fields: ["id", "books_start_date"], filter: { id: { _eq: orgId } }, limit: 1 },
      ...(closing
        ? { open: { collection: "payment_requests", fields: ["id"], filter: { organization: { _eq: orgId }, fund: { _eq: id }, status: { _in: OPEN_CHARGE } }, limit: 1 } }
        : {}),
    },
  });
  rememberOrgGate(event, orgId, read);
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  requireFundsAdmin(viewer, "Changing a fund");
  await requireModule(event, orgId, "funds");

  const funds = await ensureFunds(orgId, read.funds);
  const fund = funds.find((f) => f.id === id);
  if (!fund) throw createError({ statusCode: 404, message: "Fund not found" });
  if (fund.status === "closed") throw conflict("A closed fund stays closed.");
  if (closing && (fund.kind === "operating" || operatingFundOf(funds as FundRow[]) === id)) throw conflict("The Operating fund cannot be closed.");
  if (closing && read.open?.length) throw conflict("This fund still has open charges. Collect, waive or withdraw them first.");
  if (patch.name !== undefined && fundNameTaken(funds, patch.name, id)) throw conflict("Another active fund has that name.");
  if (patch.project) await assertProjectInOrg(orgId, patch.project);
  if (patch.opening_balance !== undefined || patch.opening_balance_date !== undefined) {
    if ((read as any).books?.[0]?.books_start_date) {
      throw createError({ statusCode: 409, message: "Change an opening through an opening adjustment.", data: { reason: "books_open" } });
    }
    await requireOurs(orgId, "fund");
  }

  const tags = patch.sirs !== undefined || patch.shares_operating_account !== undefined;
  if (tags && !paymentOptionsOn()) {
    throw createError({ statusCode: 503, statusMessage: "payment_options_not_ready", message: "Reserve tags are not set up yet." });
  }
  const rules = await readFundRules(orgId);
  if (tags && fund.kind !== "reserve") throw createError({ statusCode: 400, message: "Only a reserve fund takes that tag." });
  if (patch.sirs && rules.law !== "fl_718") throw createError({ statusCode: 400, message: "Structural-integrity reserves are a Florida condominium rule." });
  if (rules.law === "fl_718" && fund.kind === "special_assessment") {
    if (patch.purpose !== undefined && !patch.purpose?.trim()) throw conflict("A special assessment keeps its purpose (718.116(10)).");
    if (closing) {
      const balance = fundBalances({ funds: funds as FundRow[], allocations: read.allocations, expenses: read.expenses, transfers: read.transfers, coveredFees: read.coveredFees, loans: read.loans }).find((b) => b.fundId === id)?.balance ?? 0;
      if (needsCloseOut(rules.law, { kind: fund.kind, close_out: rules.funds.find((f) => f.id === id)?.close_out }, Math.round(balance * 100))) {
        throw createError({
          statusCode: 409,
          message: "Money is left in this assessment. Record whether it is returned or credited first (718.116(10)).",
          data: { reason: "close_out_required" },
        });
      }
    }
  }

  const now = new Date().toISOString();
  const { status: _status, ...fields } = patch;
  const body: Record<string, unknown> = { ...fields };
  if (body.purpose !== undefined) body.purpose = (body.purpose as string | null) || null;
  if (body.accounting_class !== undefined) body.accounting_class = (body.accounting_class as string | null) || null;
  if (closing) Object.assign(body, { status: "closed", closed_at: now, closed_by: viewer.userId });
  if (!Object.keys(body).length) throw createError({ statusCode: 400, message: "Nothing to change." });

  const row = (await getTypedDirectus().request(
    updateItem("finance_funds" as never, id as never, body as never, { fields: [...FUND_FIELDS] } as never)
  )) as any;

  let recorded: boolean | null = null;
  if (closing) {
    const mine = {
      allocations: read.allocations.filter((a) => (a.fund?.id ?? a.fund) === id),
      expenses: read.expenses.filter((e) => (e.fund?.id ?? e.fund) === id),
      transfers: read.transfers.filter((t) => (t.from_fund?.id ?? t.from_fund) === id || (t.to_fund?.id ?? t.to_fund) === id),
      // Operating's only (fundBalances books them there).
      coveredFees: read.coveredFees,
      loans: read.loans,
    };
    const held = fundBalances({ funds: funds as FundRow[], ...mine }).find((b) => b.fundId === id)?.balance ?? 0;
    const entry = buildFundClosedEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      fund: { fundId: id, name: row.name, kind: row.kind, purpose: row.purpose, ownerVisible: !!row.owner_visible },
      balance: held,
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
    });
    try {
      await writeAuditEntry(entry);
      recorded = true;
    } catch (e) {
      console.error("[funds] ledger write failed:", e);
      recorded = false;
    }
  }
  await postLedgerSafely(orgId);
  return { fund: fundOut(row), recorded };
});
