/**
 * POST /api/org/money/pay-links/switch — `{ orgId, on }`: whether owners can
 * pay from a link (docs/spec-pay-link.md §2.5, §6.4, D-117). Admin only.
 *
 * Writes `modules.pay_links`, merged into the map one save at a time
 * (`inOrgModulesQueue`, as the module toggle route does). Its own route rather
 * than `PATCH /api/hoa/modules/pay_links`: the key is not on Settings ›
 * Modules, and the switch writes its ledger entry (`pay_links_switched`).
 * Off refuses every link at once with no other write; on again makes every
 * unrevoked, unexpired link work again. Answers `{ on, changed }`.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { featureOn } from "#core/shared/finance/levels";
import { buildPayLinksSwitchedEntry } from "#core/shared/ledger/entries";
import { inOrgModulesQueue } from "#core/server/utils/org-modules-queue";

const body = z.object({ orgId: z.string().uuid(), on: z.boolean() }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Say whether paying from a link is on." });
  const { orgId, on } = parsed.data;
  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");

  return inOrgModulesQueue(orgId, async () => {
    const directus = getTypedDirectus();
    const [org] = ((await directus.request(
      readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "name", "modules"] as never, limit: 1 }),
    )) ?? []) as Array<{ id: string; name?: string | null; modules?: Record<string, unknown> | null }>;
    if (!org) throw createError({ statusCode: 404, message: "Community not found." });
    const stored = org.modules && typeof org.modules === "object" ? org.modules : {};
    const changed = featureOn(stored, "pay_links") !== on;
    if (!changed) return { on, changed };
    await directus.request(updateItem("hoa_organizations" as never, orgId as never, { modules: { ...stored, pay_links: on } } as never));
    try {
      await writeAuditEntry(
        buildPayLinksSwitchedEntry({
          organizationId: orgId,
          organizationName: org.name ?? null,
          on,
          actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
          occurredAt: new Date().toISOString(),
        }),
      );
    } catch (e) {
      console.error("[pay-links/switch] ledger write failed:", e);
    }
    return { on, changed };
  });
});
