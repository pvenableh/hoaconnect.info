/**
 * GET /api/org/money/pay-to/[id]/qr.png?orgId=&payer= — the code image, never
 * cached by a shared cache: an admin, or a member whose bill sends money to
 * this account now (docs/spec-payment-options.md §5). Anyone else gets a 404.
 */
import { paymentContext, refId } from "#core/server/utils/payment-settings";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { readHousehold, waysMember } from "#core/server/utils/ways-to-pay";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId ?? "");
  const id = String(getRouterParam(event, "id") ?? "");
  const missing = () => createError({ statusCode: 404, message: "No code for this account." });
  const stream = (file: string | null) => {
    if (!file) throw missing();
    return streamDirectusFile(event, { id: file, filename_download: "zelle-code.png" }, { transforms: false });
  };
  try {
    const ctx = await paymentContext(event, orgId, "admin");
    return stream(refId(ctx.payTo.find((a) => String(a.id) === id)?.zelle_qr));
  } catch (e: any) {
    if (e?.statusCode !== 403) throw e;
  }
  const who = await waysMember(event, orgId);
  const { ways } = await readHousehold(who.orgId, who.memberId, query.payer ? String(query.payer) : null);
  const send = ways.groups.find((g) => g.payToId === id)?.sends.find((s) => s.method === "zelle" && s.qr);
  if (!send) throw missing();
  const { payTo } = await readItemsBatch({ payTo: { collection: "pay_to_accounts", filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: ["zelle_qr"], limit: 1 } });
  return stream(refId((payTo?.[0] as any)?.zelle_qr));
});
