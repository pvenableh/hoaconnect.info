/**
 * PATCH /api/org/money/charge-asks — { orgId, managers_may_ask }: whether
 * property managers with the Projects grant may ask to Move or Waive a charge
 * (plan-payments-easy Decided 13, amended). An admin or a board seat. Merges
 * the one key into `modules`; a real change writes a board audit line.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildCollectionRulesChangedEntry } from "#core/shared/ledger/entries";
import { MANAGER_CHARGE_ASKS_KEY, managersMayAskCharges } from "#core/shared/money/charge-asks";
import { loadFeatureOrg } from "#core/server/utils/features";
import { inOrgModulesQueue } from "#core/server/utils/org-modules-queue";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    managers_may_ask: z.boolean({ message: "Say whether managers may ask." }),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, managers_may_ask: on } = parsed.data;

  await requireAdminOrBoardSeat(event, orgId);
  await requireModule(event, orgId, "payments");
  await requireNoAccountingLead(orgId);

  const { modules, changed } = await inOrgModulesQueue(orgId, async () => {
    const org = await loadFeatureOrg(orgId);
    const stored = org.modules && typeof org.modules === "object" ? (org.modules as Record<string, unknown>) : {};
    if (managersMayAskCharges(stored) === on) return { modules: stored, changed: false };
    const next = { ...stored, [MANAGER_CHARGE_ASKS_KEY]: on };
    await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { modules: next } as never));
    return { modules: next, changed: true };
  });

  if (changed) {
    try {
      await writeAuditEntry(
        buildCollectionRulesChangedEntry({
          organizationId: orgId,
          organizationName: await orgName(orgId),
          changes: [`managers asking to move or waive charges ${on ? "off → on" : "on → off"}`],
          values: { [MANAGER_CHARGE_ASKS_KEY]: on },
          actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
          occurredAt: new Date().toISOString(),
          heading: "Payment settings",
        })
      );
    } catch (e) {
      console.error("[charge-asks] ledger write failed:", e);
    }
  }
  return { managers_may_ask: on, modules, changed };
});
