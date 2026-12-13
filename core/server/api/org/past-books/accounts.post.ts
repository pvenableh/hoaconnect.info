/**
 * POST /api/org/past-books/accounts — { orgId, name, mask?, fund? } — an
 * account the community has statements of but no bank link
 * (docs/spec-past-books.md §2.2, §13).
 *
 * A `bank_accounts` row with no connection, `external_id` `manual:<uuid>`,
 * `status: statements`, never shown to owners and never a deposit
 * destination. Every live reader leaves a `statements` account out, so it
 * never shows a balance, a trend or a holding. `fund` is one of the
 * community's funds, or none (Operating).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { randomUUID } from "node:crypto";
import { createItem } from "@directus/sdk";
import { accountOut, bankOrgId, guardBank, ACCOUNT_FIELDS } from "#core/server/utils/bank";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, raw.orgId);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 120) refusePast(400, "bad_name", "Name the account in 1 to 120 characters.");
  const mask = raw.mask == null || raw.mask === "" ? null : String(raw.mask).trim();
  if (mask != null && !/^\d{4}$/.test(mask)) refusePast(400, "bad_mask", "Enter the account number's last four digits.");
  const fund = raw.fund == null || raw.fund === "" ? null : String(raw.fund);

  const { read } = await pastBooksGate(event, orgId, "canUpload", "Adding an account from statements", {
    write: true,
    specs: fund ? { fund: { collection: "finance_funds", fields: ["id", "status"], filter: { organization: { _eq: orgId }, id: { _eq: fund } }, limit: 1 } } : {},
  });
  if (fund && !read.fund?.[0]) refusePast(400, "bad_fund", "Choose one of this community's funds.");

  const row = await guardBank(() =>
    getTypedDirectus().request(
      createItem(
        "bank_accounts" as any,
        {
          organization: orgId,
          connection: null,
          external_id: `manual:${randomUUID()}`,
          name,
          mask,
          fund,
          owner_visible: false,
          receives_payments: false,
          status: "statements",
        } as any,
        { fields: [...ACCOUNT_FIELDS] } as any,
      ),
    ),
  );
  return { account: accountOut(row as Record<string, any>) };
});
