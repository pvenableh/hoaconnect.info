/**
 * POST /api/org/funds — { orgId, fund: { kind, name, purpose?, target_amount?,
 * project?, owner_visible?, opening_balance?, opening_balance_date?, sort? } }
 * (docs/spec-funds.md §4). Admins only (Q8): a board seat or a manager with
 * money:enter cannot open a fund.
 *
 * Operating is the community's own, made by ensureFunds, never here. A name
 * is unique among active funds (409); a project must be the community's.
 * `owner_visible` defaults to true (Q1). The author is set in a second write
 * (create-as.ts); the ledger entry `fund_opened` is written by the route.
 */
import { buildFundOpenedEntry } from "#core/shared/ledger/entries";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = createFundBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw fundsBodyError(parsed);
  const { orgId, fund } = parsed.data;
  const read = await readFundRows(orgId, { extra: { members: orgMembersSpec(orgId), ...orgGateSpecs(orgId) } });
  rememberOrgGate(event, orgId, read);
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  requireFundsAdmin(viewer, "Opening a fund");
  await requireModule(event, orgId, "funds");

  const funds = await ensureFunds(orgId, read.funds);
  if (fundNameTaken(funds, fund.name)) throw createError({ statusCode: 409, message: "Another active fund has that name." });
  await assertProjectInOrg(orgId, fund.project);

  const row = await createAs(
    "finance_funds",
    {
      organization: orgId, name: fund.name, kind: fund.kind, status: "active",
      owner_visible: fund.owner_visible ?? true, purpose: fund.purpose || null, target_amount: fund.target_amount ?? null,
      project: fund.project ?? null, sort: fund.sort ?? null,
      opening_balance: fund.opening_balance ?? 0, opening_balance_date: fund.opening_balance_date ?? null,
    },
    viewer.userId,
    { query: { fields: [...FUND_FIELDS] } }
  );

  const entry = buildFundOpenedEntry({
    organizationId: orgId,
    organizationName: await orgName(orgId),
    fund: { fundId: row.id, name: row.name, kind: row.kind, purpose: row.purpose, ownerVisible: !!row.owner_visible },
    actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
    occurredAt: new Date().toISOString(),
  });
  let recorded = false;
  try {
    await writeAuditEntry(entry);
    recorded = true;
  } catch (e) {
    console.error("[funds] ledger write failed:", e);
  }
  return { fund: fundOut(row), recorded };
});
