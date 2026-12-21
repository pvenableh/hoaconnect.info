/**
 * POST /api/org/quickbooks/push — { orgId, state: "on" | "paused", from?,
 * preview? } (spec-quickbooks-push §7.1). Admin.
 *
 * Starting needs every account role in use chosen. `from` is the first day
 * whose rows are written; it is fixed once writing has started. `preview`
 * answers what the first pass would write, and writes nothing.
 */
import { readItems, updateItem } from "@directus/sdk";
import { planPush, planSummary } from "#core/shared/quickbooks/push";
import { waitWords } from "#core/shared/quickbooks/push-words";
import { buildQuickbooksWritingStartedEntry } from "#core/shared/ledger/entries";
import { readPushState } from "#core/server/quickbooks/push";
import { recordQuickbooksEntry } from "#core/server/quickbooks/oauth";
import { pushCtxFor, pushGate, refuseSetup } from "#core/server/quickbooks/setup";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canChoose", "Writing to QuickBooks");
  const state = raw?.state;
  if (state !== "on" && state !== "paused") refuseSetup(400, "bad_state", "Choose on or paused.");
  if (state === "paused") {
    if (!link.push_from) refuseSetup(409, "not_started", "Writing has not started.");
    await getTypedDirectus().request(updateItem("quickbooks_links" as any, link.id, { push_state: "paused" } as any, { fields: ["id"] } as any));
    return { state: "paused" };
  }
  if (link.status !== "live" && link.status !== "failing") refuseSetup(409, "not_live", "The first copy from QuickBooks is still running.");

  const asked = typeof raw?.from === "string" && DAY.test(raw.from) ? raw.from : null;
  const from: string = String(link.push_from ?? "").slice(0, 10) || asked || new Date().toISOString().slice(0, 10);
  const orgs = (await getTypedDirectus().request(
    readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["books_start_date"], limit: 1 } as any)
  )) as Array<{ books_start_date?: string | null }>;
  const booksFrom = String(orgs?.[0]?.books_start_date ?? "").slice(0, 10);
  if (booksFrom && from < booksFrom) refuseSetup(400, "before_books", `Your books start on ${booksFrom}. Choose that day or later.`);

  const ctx = await pushCtxFor(orgId, link, { push_from: from, push_state: "on" });
  const plan = planPush((await readPushState(ctx)).state);
  const missing = [
    ...new Set(plan.waits.filter((w) => w.reason === "account_missing").map((w) => waitWords({ reason: w.reason, subject: w.subject, role: w.role }).words)),
  ];
  const summary = planSummary(plan);
  const unmatched = plan.waits.filter((w) => w.reason === "customer_missing").length;
  if (raw?.preview === true) return { from, summary, missing, unmatched };
  if (missing.length) refuseSetup(409, "accounts_missing", "Choose the QuickBooks accounts first.", { missing });

  await getTypedDirectus().request(updateItem("quickbooks_links" as any, link.id, { push_state: "on", push_from: from } as any, { fields: ["id"] } as any));
  if (!link.push_from) {
    const session = await requireUserSession(event);
    await recordQuickbooksEntry(
      buildQuickbooksWritingStartedEntry({
        organizationId: orgId,
        from,
        actor: await ledgerActorFor(orgId, session.user as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  }
  return { state: "on", from, summary };
});
