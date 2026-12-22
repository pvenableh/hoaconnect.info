/**
 * GET /api/org/role-context?orgId= — the caller's RoleContext in one org
 * (docs/spec-role-context.md), plus the actor hats and capabilities that
 * /api/org/capabilities returns, so one fetch serves both.
 *
 * Org-scoped: the context is the session user's own, in the org asked for. A
 * caller with no active or pending membership there gets 403 (the App Admin
 * excepted), so this cannot be used to learn anything about another community.
 * Drives UI only — routes still enforce on their own.
 *
 * `ai`: which AI surfaces the caller may use, as the AI routes enforce it. The
 * community's settings ride in the role context's own batch.
 *
 * `billed`: has a tenant ever been charged here? A tenant's dock offers
 * Payments only then (registry `navEntriesFor`); an owner always pays dues, so
 * the read is made for a tenant alone and is null for everyone else.
 *
 * `pages`: the community's pages as this caller's member nav shows them
 * (docs/spec-pages.md, "Nav"; Decided 5): how many the pages list holds (the
 * `pages` entry shows only when there is one) and the pinned ones, for
 * `pinnedPageEntries`. The pages ride in the role context's own batch, so the
 * layouts learn them without a request of their own.
 *
 * `pastHelper`: the caller's past books helper grant that holds now
 * (docs/spec-past-books.md PB.11), so the nav offers Past Years; null
 * otherwise, and always before PB.11's schema is there.
 */
import { readItems } from "@directus/sdk";
import { aiAllowedFor } from "#core/server/utils/ai-access";
import { pageViewerOf } from "#core/shared/pages/access";
import { memberPageNav, pageNavSpec } from "#core/server/utils/page-reads";
import { helpersReady } from "#core/server/utils/past-books";
import { HELPER_LEVELS } from "#core/shared/bank/past-helpers";
import { booksGrantFor } from "#core/server/utils/books-access";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const helperSpec = helpersReady() && userId
    ? {
        pastHelper: {
          collection: "past_helpers",
          fields: ["id", "level", "expires_at", "member"],
          filter: { organization: { _eq: orgId }, user: { _eq: userId }, revoked_at: { _null: true }, expires_at: { _gt: new Date().toISOString() } },
          sort: ["-expires_at"],
          limit: 1,
        },
      }
    : {};
  const extra: Record<string, any> = { pages: pageNavSpec(orgId), ...helperSpec };
  const { context, allowed, rows } = await getRoleContextWith(event, orgId, extra);
  if (!allowed) throw createError({ statusCode: 403, message: "Not a member of this community" });
  const nav = memberPageNav(rows.pages ?? [], pageViewerOf(context));

  const [{ actors, capabilities }, ai, billed] = await Promise.all([
    resolveCapabilities(event, orgId),
    aiAllowedFor(event, orgId),
    context.residency === "tenant" && context.membershipId ? tenantBilled(orgId, context.membershipId) : Promise.resolve(null),
  ]);
  // A grant holds only while its membership is the caller's active one (the routes check it again).
  const grant = rows.pastHelper?.[0];
  const grantMember = grant ? String(grant.member && typeof grant.member === "object" ? grant.member.id : grant.member) : null;
  const pastHelper =
    grant && context.active && grantMember === context.membershipId
      ? { level: (HELPER_LEVELS as readonly string[]).includes(grant.level) ? grant.level : "read_note", expiresAt: grant.expires_at ?? null }
      : null;
  // A right over the books (docs/spec-month-close.md §7), for people the money capability does not already admit (an accountant, an adviser).
  const booksGrant = capabilities.includes("money:read" as never) ? false : await booksGrantFor(event, orgId);
  return { context, actors, capabilities, ai, billed, pages: { listed: nav.pages.length, pinned: nav.pinned }, pastHelper, booksGrant };
});

/** Any charge on the caller's own membership that is not a draft or withdrawn. Unknown on failure. */
async function tenantBilled(orgId: string, membershipId: string): Promise<boolean | null> {
  try {
    const rows = await getTypedDirectus().request(
      readItems("payment_requests" as any, {
        filter: { member: { _eq: membershipId }, organization: { _eq: orgId }, status: { _nin: ["draft", "canceled"] } },
        fields: ["id"],
        limit: 1,
      } as any),
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return null;
  }
}
