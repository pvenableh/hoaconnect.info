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
 */
import { updateItem } from "@directus/sdk";
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { buildFundClosedEntry } from "#core/shared/ledger/entries";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";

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
    await requireNoAccountingLead(orgId);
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
  return { fund: fundOut(row), recorded };
});
