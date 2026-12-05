/**
 * PATCH /api/org/bank/accounts/:id — { orgId, fund?, owner_visible?,
 * receives_payments?, status?, name? } (docs/spec-bank-accounts.md §4).
 *
 *   fund               this community's open fund, or null (reads as Operating)
 *   owner_visible      whether owners see the balance (Q2). Mapping the account
 *                      to a fund other than Operating, without saying, turns it
 *                      off (Decided 2: on for Operating-mapped accounts only)
 *   receives_payments  true clears every other account's flag (at most one)
 *   status             `hidden` or `active`; a disconnected account stays so
 *   name               1 to 120 characters
 *
 * Writes `bank_account_mapped` when the fund changes. Who: admins (`canMap`),
 * then the Track `bank_feed` module.
 */
import { updateItem, updateItems } from "@directus/sdk";
import { bankGate, bankOrgId, buildBankAccountMappedEntry, guardBank, readBankAccounts, readBankRows, recordBankEntry, refuseBank, bankRefId, accountOut } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  await bankGate(event, orgId, "canMap", "Mapping a bank account");

  const accounts = await readBankAccounts(orgId);
  const account = accounts.find((a) => a.id === id);
  if (!account) refuseBank(404, "not_found");

  const patch: Record<string, unknown> = {};
  let fundName: string | null = null;
  let fundChanged = false;
  let nonOperating = false;

  if (raw?.fund !== undefined) {
    if (raw.fund === null) {
      patch.fund = null;
      fundName = "Operating";
    } else {
      const fundId = typeof raw.fund === "string" ? raw.fund.trim() : "";
      const [fund] = fundId
        ? await readBankRows("finance_funds", { filter: { id: { _eq: fundId }, organization: { _eq: orgId } }, fields: ["id", "name", "kind", "status"], limit: 1 })
        : [];
      if (!fund || (fund.status ?? "active") === "closed") refuseBank(400, "bad_fund");
      patch.fund = fund.id;
      fundName = String(fund.name ?? "the");
      nonOperating = fund.kind !== "operating";
    }
    fundChanged = (bankRefId(account.fund) ?? null) !== (patch.fund ?? null);
    if (!fundChanged) delete patch.fund;
  }
  if (raw?.owner_visible !== undefined) {
    if (typeof raw.owner_visible !== "boolean") refuseBank(400, "nothing_to_change");
    patch.owner_visible = raw.owner_visible;
  } else if (fundChanged && nonOperating && account.owner_visible !== false) {
    // A reserve's balance is not shown to owners unless an admin says so.
    patch.owner_visible = false;
  }
  if (raw?.receives_payments !== undefined) {
    if (typeof raw.receives_payments !== "boolean") refuseBank(400, "nothing_to_change");
    patch.receives_payments = raw.receives_payments;
  }
  if (raw?.status !== undefined) {
    if (raw.status !== "hidden" && raw.status !== "active") refuseBank(400, "bad_status");
    if (account.status === "disconnected") refuseBank(409, "account_disconnected");
    patch.status = raw.status;
  }
  if (raw?.name !== undefined) {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || name.length > 120) refuseBank(400, "bad_name");
    patch.name = name;
  }
  if (!Object.keys(patch).length) refuseBank(400, "nothing_to_change");

  const directus = getTypedDirectus();
  if (patch.receives_payments === true) {
    const others = accounts.filter((a) => a.id !== id && a.receives_payments === true).map((a) => a.id);
    if (others.length) await guardBank(() => directus.request(updateItems("bank_accounts" as any, others, { receives_payments: false } as any, { fields: ["id"] } as any)));
  }
  await guardBank(() => directus.request(updateItem("bank_accounts" as any, id, patch as any, { fields: ["id"] } as any)));

  let recorded: boolean | undefined;
  if (fundChanged) {
    recorded = await recordBankEntry(
      buildBankAccountMappedEntry({
        organizationId: orgId,
        account: { id, name: (patch.name as string | undefined) ?? account.name, mask: account.mask },
        fundName: fundName ?? "Operating",
        actor: await ledgerActorFor(orgId, (await requireUserSession(event)).user as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  }
  return { account: accountOut({ ...account, ...patch }), ...(recorded === undefined ? {} : { recorded }) };
});
