/**
 * PATCH /api/org/money/finance-switches — { orgId, owners_see_finances?,
 * owners_see_vendors? } (docs/plan-finance-dashboard.md §4). Admin only: the
 * only writer of the two switches (Setup › Payments). Owners see Finances
 * unless the first is false; they see vendors there only when the second is true.
 * One Community Ledger line says what changed.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildCollectionRulesChangedEntry } from "#core/shared/ledger/entries";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    owners_see_finances: z.boolean().optional(),
    owners_see_vendors: z.boolean().optional(),
  })
  .strict();

const LABELS = { owners_see_finances: "owners can see Finances", owners_see_vendors: "Finances shows owners the vendors" } as const;
type Field = keyof typeof LABELS;
const FIELDS = Object.keys(LABELS) as Field[];

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, ...sent } = parsed.data;

  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "expenses");

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["name", ...FIELDS] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });

  // Unset reads as the default: finances on, vendors off.
  const before = { owners_see_finances: org.owners_see_finances !== false, owners_see_vendors: org.owners_see_vendors === true };
  const patch = Object.fromEntries(FIELDS.filter((f) => sent[f] !== undefined && sent[f] !== before[f]).map((f) => [f, sent[f]])) as Partial<Record<Field, boolean>>;
  const after = { ...before, ...patch };
  const changed = Object.keys(patch) as Field[];
  if (!changed.length) return after;

  await directus.request(updateItem("hoa_organizations" as never, orgId as never, patch as never, { fields: ["id"] } as never));

  try {
    await writeAuditEntry(
      buildCollectionRulesChangedEntry({
        organizationId: orgId,
        organizationName: org.name ?? null,
        changes: changed.map((f) => `${LABELS[f]} ${before[f] ? "on" : "off"} → ${after[f] ? "on" : "off"}`),
        values: after,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
        heading: "Finances",
      })
    );
  } catch (e) {
    console.error("[finance-switches] ledger write failed:", e);
  }
  return after;
});
