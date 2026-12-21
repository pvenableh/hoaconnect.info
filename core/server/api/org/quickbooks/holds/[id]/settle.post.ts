/**
 * POST /api/org/quickbooks/holds/[id]/settle — { orgId, decision }
 * (spec-quickbooks-push §3.6). Admin or billing manager. Nothing is merged or
 * dropped by the app: a person says which it is.
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { startCursor } from "#core/shared/quickbooks/cursor";
import { requestIdOf } from "#core/shared/quickbooks/push";
import { settleHold, type HoldDecision } from "#core/shared/quickbooks/holds";
import { buildQuickbooksHoldSettledEntry } from "#core/shared/ledger/entries";
import { HOLD_FIELDS, readOutbox } from "#core/server/quickbooks/push";
import { recordQuickbooksEntry, refId } from "#core/server/quickbooks/oauth";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link, viewer } = await pushGate(event, raw?.orgId, "canSettle", "Settling QuickBooks items");
  const id = String(getRouterParam(event, "id") ?? "");
  const rows = (await getTypedDirectus().request(
    readItems("quickbooks_holds" as any, { filter: { id: { _eq: id }, link: { _eq: link.id } }, fields: [...HOLD_FIELDS], limit: 1 } as any)
  )) as Array<Record<string, any>>;
  const hold = rows?.[0];
  if (!hold) refuseSetup(404, "not_found", "That is already settled.");
  const h = hold!;
  const outbox = await readOutbox(link.id);
  const result = settleHold(
    {
      holdKey: String(h.hold_key),
      reason: h.reason,
      status: h.status,
      decision: h.decision ?? null,
      qboEntity: h.qbo_entity ?? null,
      qboId: h.qbo_id ?? null,
      transactionId: refId(h.transaction),
      chargeId: refId(h.charge),
    } as any,
    String(raw?.decision ?? "") as HoldDecision,
    { outbox: outbox.map((r) => ({ kind: r.kind, sourceId: String(r.source_id), dedupeKey: String(r.dedupe_key), status: r.status })) as any }
  );
  if (result.ok === false) {
    refuseSetup(409, result.error, result.error === "already_settled" ? "That is already settled." : "That choice is not offered for this one.");
  }
  const done = result as Extract<typeof result, { ok: true }>;

  if (done.outbox) {
    const have = outbox.find((r) => r.dedupe_key === done.outbox!.dedupeKey);
    const patch = { status: "not_needed", qbo_id: done.outbox.qboId, qbo_entity: "Payment" };
    if (have) await getTypedDirectus().request(updateItem("quickbooks_outbox" as any, have.id, patch as any, { fields: ["id"] } as any));
    else {
      await getTypedDirectus().request(
        createItem(
          "quickbooks_outbox" as any,
          {
            organization: orgId,
            link: link.id,
            kind: "payment",
            source_collection: "payment_transactions",
            source_id: refId(h.transaction),
            dedupe_key: done.outbox.dedupeKey,
            request_id: requestIdOf(done.outbox.dedupeKey),
            payload_hash: "",
            attempts: 0,
            ...patch,
          } as any,
          { fields: ["id"] } as any
        )
      );
    }
    await getTypedDirectus().request(
      updateItem("payment_transactions" as any, refId(h.transaction)!, { qbo_realm: link.realm_id, qbo_id: done.outbox.qboId, origin: "app" } as any, { fields: ["id"] } as any)
    );
  }
  await getTypedDirectus().request(
    updateItem(
      "quickbooks_holds" as any,
      h.id,
      { status: done.hold.status, decision: done.hold.decision, ...(done.hold.status === "settled" ? { settled_by: viewer.userId, settled_at: new Date().toISOString() } : {}) } as any,
      { fields: ["id"] } as any
    )
  );
  // The copy already read past this object: read the company again so it is taken up.
  if (done.copy || done.restore) {
    await getTypedDirectus().request(
      updateItem(
        "quickbooks_links" as any,
        link.id,
        { dirty_since: new Date().toISOString(), ...(done.copy ? { backfill_cursor: { ...startCursor(), since: new Date().toISOString(), reconcile: true } } : {}) } as any,
        { fields: ["id"] } as any
      )
    );
  }
  if (done.hold.status === "settled") {
    const session = await requireUserSession(event);
    await recordQuickbooksEntry(
      buildQuickbooksHoldSettledEntry({
        organizationId: orgId,
        reason: String(h.reason),
        decision: done.hold.decision,
        actor: await ledgerActorFor(orgId, session.user as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  }
  return { status: done.hold.status, ...(done.deleteInQuickbooks ? { deleteInQuickbooks: done.deleteInQuickbooks } : {}) };
});
