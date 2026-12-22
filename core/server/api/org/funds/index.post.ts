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
 *
 * Once the books are open (docs/spec-payments-desk.md §21.3) a new fund opens
 * at 0, dated the day it is made: a later opening figure, if the accountant
 * finds one, is a fund adjustment.
 */
import { buildFundOpenedEntry } from "#core/shared/ledger/entries";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { readFundRules } from "#core/server/utils/fund-rules";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = createFundBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw fundsBodyError(parsed);
  const { orgId, fund } = parsed.data;
  const read = await readFundRows(orgId, {
    fees: false,
    extra: {
      members: orgMembersSpec(orgId),
      ...orgGateSpecs(orgId),
      books: { collection: "hoa_organizations", fields: ["id", "books_start_date", "timezone"], filter: { id: { _eq: orgId } }, limit: 1 },
    },
  });
  rememberOrgGate(event, orgId, read);
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  requireFundsAdmin(viewer, "Opening a fund");
  await requireModule(event, orgId, "funds");

  const funds = await ensureFunds(orgId, read.funds);
  if (fundNameTaken(funds, fund.name)) throw createError({ statusCode: 409, message: "Another active fund has that name." });
  await assertProjectInOrg(orgId, fund.project);
  if (fund.kind === "special_assessment" && !fund.purpose?.trim() && (await readFundRules(orgId)).law) {
    throw createError({ statusCode: 400, message: "Say what the special assessment is for." });
  }

  const books = (read as any).books?.[0] as { books_start_date?: string | null; timezone?: string | null } | undefined;
  const opening = books?.books_start_date
    ? { opening_balance: 0, opening_balance_date: localIsoDate(orgTimeZone(books), new Date()) }
    : { opening_balance: fund.opening_balance ?? 0, opening_balance_date: fund.opening_balance_date ?? null };
  const row = await createAs(
    "finance_funds",
    {
      organization: orgId, name: fund.name, kind: fund.kind, status: "active",
      owner_visible: fund.owner_visible ?? true, purpose: fund.purpose || null, target_amount: fund.target_amount ?? null,
      project: fund.project ?? null, sort: fund.sort ?? null,
      ...opening,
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
  await postLedgerSafely(orgId);
  return { fund: fundOut(row), recorded };
});
