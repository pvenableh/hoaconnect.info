/**
 * POST /api/quickbooks/webhook — Intuit's change notice (docs/spec-quickbooks.md §4).
 * No session: the `intuit-signature` header is the proof. A valid notice only
 * sets `dirty_since` (now, if not already set) on each known company's
 * non-frozen link; the sync worker does the reading. One read, one batched
 * update, 200 fast. An unknown company is ignored. Nothing of the body is logged.
 */
import { readItems, updateItems } from "@directus/sdk";
import { realmsOf, verifyIntuitSignature } from "#core/server/quickbooks/webhook";
import { schemaMissing } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  const verifier = String((useRuntimeConfig(event) as Record<string, unknown>).quickbooksWebhookVerifierToken ?? "").trim();
  if (!verifier) throw createError({ statusCode: 503, statusMessage: "not_configured", message: "not_configured", data: { reason: "not_configured" } });

  const raw = await readRawBody(event, false);
  const header = getHeader(event, "intuit-signature") ?? null;
  if (!raw || !verifyIntuitSignature(raw, header, verifier)) {
    throw createError({ statusCode: 401, statusMessage: "bad_signature", message: "bad_signature" });
  }

  let realms: string[];
  try {
    realms = realmsOf(JSON.parse(raw.toString("utf8")));
  } catch {
    return { ok: true };
  }
  if (!realms.length) return { ok: true };

  try {
    const directus = getTypedDirectus();
    const links = (await directus.request(
      readItems("quickbooks_links" as never, {
        filter: { _and: [{ qbo_realm: { _in: realms } }, { status: { _neq: "frozen" } }, { dirty_since: { _null: true } }] } as never,
        fields: ["id"] as never,
        limit: -1,
      })
    )) as Array<{ id: string }>;
    const ids = (links ?? []).map((l) => l.id);
    if (ids.length) await directus.request(updateItems("quickbooks_links" as never, ids as never, { dirty_since: new Date().toISOString() } as never));
  } catch (e) {
    if (!schemaMissing(e)) throw e;
  }
  return { ok: true };
});
