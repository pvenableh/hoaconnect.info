/**
 * One statement per household per send (package 4.12): before a household's
 * email goes, its `statement_sends` row is made with a unique `send_key`
 * (`statementSendKey`: community, the sheet's request key, household). A
 * second request with the same key, a retry or a double submit, finds the row
 * and sends nothing; one that failed is tried again.
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { isRecordNotUnique, statementSendKey } from "#core/shared/funds/dedupe";

export interface SendClaim {
  orgId: string;
  requestKey: string;
  memberId: string;
  from: string;
  to: string;
  userId: string | null;
}

/** The row's id when this request sends to the household; null when another request has (or is). */
export async function claimStatementSend(c: SendClaim): Promise<string | null> {
  const d = getTypedDirectus();
  const send_key = statementSendKey(c.orgId, c.requestKey, c.memberId);
  try {
    const row = (await d.request(
      createItem("statement_sends" as never, {
        organization: c.orgId,
        member: c.memberId,
        send_key,
        period_from: c.from,
        period_to: c.to,
        status: "sending",
        sent_by: c.userId,
      } as never, { fields: ["id"] } as never)
    )) as { id: string };
    return String(row.id);
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    const [prior] = ((await d.request(
      readItems("statement_sends" as never, { filter: { send_key: { _eq: send_key } }, fields: ["id", "status"], limit: 1 } as never)
    )) ?? []) as Array<{ id: string; status: string }>;
    if (!prior || prior.status !== "failed") return null;
    await d.request(updateItem("statement_sends" as never, prior.id as never, { status: "sending" } as never, { fields: ["id"] } as never));
    return String(prior.id);
  }
}

/** Marks the claimed row sent or failed. A write failure here only loses the status. */
export async function settleStatementSend(id: string, ok: boolean): Promise<void> {
  try {
    await getTypedDirectus().request(updateItem("statement_sends" as never, id as never, { status: ok ? "sent" : "failed" } as never, { fields: ["id"] } as never));
  } catch (e) {
    console.warn("[statements/send] status not saved", id, (e as Error).message);
  }
}
