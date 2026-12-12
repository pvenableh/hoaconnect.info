// GET /api/ops/ai-settings-changes — who changed a community's assistant
// settings, when, and from what to what (docs/plan-ai-access.md §2.21). Query:
// org (one community), limit (default 100). App Admin only (`ai.content`).
import { requireOpsPermission } from "#core/server/utils/admin-auth";
import { readItemsBatch } from "#core/server/utils/directus-graphql";

const name = (p: any) => [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim() || p?.email || null;

export default defineEventHandler(async (event) => {
  await requireOpsPermission(event, "ai.content");
  const query = getQuery(event);
  const org = String(query.org ?? "").trim();
  const limit = Math.min(500, Math.max(1, Math.floor(Number(query.limit) || 100)));
  const { changes } = await readItemsBatch({
    changes: {
      collection: "ai_settings_changes",
      filter: org ? { organization: { _eq: org } } : {},
      fields: [
        "id", "date_created", "kind", "before", "after", "organization.id", "organization.name",
        "actor.first_name", "actor.last_name", "actor.email", "subject_member.first_name", "subject_member.last_name",
      ],
      sort: ["-date_created"],
      limit,
    },
  });
  return {
    changes: changes.map((c: any) => ({
      id: c.id,
      date: c.date_created,
      orgId: c.organization?.id ?? null,
      community: c.organization?.name ?? "Unknown community",
      actor: name(c.actor) ?? "Unknown person",
      member: name(c.subject_member),
      kind: c.kind,
      before: c.before,
      after: c.after,
    })),
  };
});
