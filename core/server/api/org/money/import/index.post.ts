/**
 * POST /api/org/money/import — bring a previewed file in
 * (docs/spec-payment-options.md §6.6). Another system's balances and payments
 * go to `external_ledger`, never to charges. In the app's own books only
 * payments are imported, each recorded as an offline payment with a replay key,
 * 200 a request. `next` is where the following request starts.
 */
import { createHash, randomUUID } from "node:crypto";
import { createItem, updateItem } from "@directus/sdk";
import { dedupeKeyFor, type LedgerRow } from "#core/shared/payments/csv-import";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { offlineReadSpecs, recordOffline } from "#core/server/utils/record-offline";
import { requireLedgerFiles } from "#core/server/utils/ledger-files";
import { hashOf, IMPORT_BODY, readImport } from "#core/server/utils/ledger-import";

const PAYMENTS_A_REQUEST = 200;

/** A replay key as the record route takes it: a UUID, the same for the same row. */
export const keyUuid = (key: string) => {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = IMPORT_BODY.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Choose a CSV file under 1 MB." });
  const { orgId, kind, text, hash, offset = 0 } = parsed.data;
  const { userId } = await requireLedgerFiles(event, orgId, "import");
  if (hash !== hashOf(text)) throw createError({ statusCode: 409, message: "The file changed since the preview. Preview it again.", data: { reason: "file_changed" } });
  const { rows, problems, billed, setup } = await readImport(orgId, kind, text);
  const directus = getTypedDirectus();

  if (setup === "other_system") {
    const keys = rows.map((r) => dedupeKeyFor(orgId, "ext", kind, r));
    const { held } = await readItemsBatch({
      held: { collection: "external_ledger", filter: { organization: { _eq: orgId }, dedupe_key: { _in: keys } }, fields: ["id", "dedupe_key"], limit: -1 },
    });
    const existing = new Map(((held ?? []) as any[]).map((r) => [r.dedupe_key, r.id]));
    const importId = randomUUID();
    let added = 0;
    let updated = 0;
    for (const [i, r] of rows.entries()) {
      const id = existing.get(keys[i]);
      // A second file for the same day updates the figure; a payment already in stays as it is.
      if (id && kind === "payment") continue;
      if (id) {
        await directus.request(updateItem("external_ledger" as never, id as never, { amount: r.cents / 100, import_id: importId } as never));
        updated++;
        continue;
      }
      await directus.request(
        createItem("external_ledger" as never, {
          organization: orgId,
          kind,
          unit: r.unitId,
          unit_number: r.unitNumber,
          member: billed.get(r.unitId)?.memberId ?? null,
          day: r.day,
          amount: r.cents / 100,
          method: r.method,
          reference: r.reference,
          import_id: importId,
          dedupe_key: keys[i],
          imported_by: userId,
        } as never),
      );
      added++;
    }
    return { added, updated, skipped: rows.length - added - updated, problems, next: null };
  }

  const part = rows.slice(offset, offset + PAYMENTS_A_REQUEST);
  let added = 0;
  const unrecorded = [...problems];
  for (const r of part) {
    const household = billed.get(r.unitId);
    if (!household) {
      unrecorded.push({ line: r.line, message: "No owner is on this unit, so it was not recorded." });
      continue;
    }
    try {
      // The same file again answers the first booking: not counted as added.
      const booked = (await recordRow(r, household.memberId)) as { replayed?: boolean } | undefined;
      if (!booked?.replayed) added++;
    } catch (e: any) {
      // A row already imported is not an error; anything else is said by its line.
      if (e?.data?.reason !== "already_imported") unrecorded.push({ line: r.line, message: e?.statusMessage || e?.message || "Not recorded." });
    }
  }
  const next = offset + part.length < rows.length ? offset + part.length : null;
  return { added, updated: 0, skipped: part.length - added, problems: unrecorded, next };

  async function recordRow(r: LedgerRow, memberId: string) {
    const dedupeKey = dedupeKeyFor(orgId, "import", kind, r);
    const body = {
      orgId,
      memberId,
      amount: r.cents / 100,
      method: /zelle/i.test(r.method ?? "") ? "zelle" : /cash/i.test(r.method ?? "") ? "cash" : "check",
      receivedOn: r.day,
      reference: r.reference,
      clientKey: keyUuid(dedupeKey),
    };
    const { read, owners } = await readBatchWithOwners(readItemsBatch, offlineReadSpecs(orgId, { memberId, clientKey: body.clientKey }), orgId);
    refuseNotOurs(owners.offline_payment, "offline_payment");
    return recordOffline(event, {
      orgId,
      user: session.user,
      read,
      body,
      dedupeKey,
      onTaken: () => {
        throw createError({ statusCode: 409, message: "Already imported.", data: { reason: "already_imported" } });
      },
    });
  }
});
