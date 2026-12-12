/**
 * GET /api/org/directory?orgId= — the community's active members with their
 * contact fields, for /manage/directory (docs/spec-delegation.md).
 *
 * GET /api/org/directory?orgId=&orgIds=a,b,c — the same across the caller's
 * communities (docs/plan-ux-rollout.md W8.6, "All my communities"). `orgId`
 * (the page's community) must pass as before; each of `orgIds` is checked
 * with the same gate, and a community the caller cannot work `directory` in
 * is left out, never refused aloud and never read back. Each member carries
 * its `organization`, and `communities` names the ones returned.
 *
 * Who: admin, a property manager with the `directory` grant, or a helper or
 * committee holding it, per community. Read with the app's token, so a helper
 * (a plain HOA Member in Directus) sees what a manager sees, and nobody else does.
 *
 * Reads (Directus serves requests in turn, ~40 ms each):
 *   one community   ONE request: the members read rides with the caller's
 *                   standing in the community (readForArea).
 *   all             ONE request for the page's community carrying the members
 *                   of every asked community (`organization: { _in }`), their
 *                   names, and the caller's standing there; plus ONE standing
 *                   request per other community, sent together, so the gate
 *                   answers each from the request cache. N communities, N
 *                   requests; the members are read once. (Making it one would
 *                   need a several-community access snapshot in
 *                   access-snapshot.ts.)
 */
import { readBeforeGate, readForArea, requireOrgId } from "#core/server/utils/area-reads";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { RESIDENCY_LABEL_FIELDS, isCurrentLink, residencyLabel } from "#core/shared/members/residency";

const DIRECTORY_FIELDS = ["id", "first_name", "last_name", "email", "phone", "member_type"] as const;
/** The unit numbers the row and the search show (the current links only). */
const UNIT_FIELDS = ["units.unit_id.unit_number"] as const;
/** At most this many communities in one "all" read. */
export const MAX_COMMUNITIES = 25;

function directorySpec(org: Record<string, unknown>, extra: readonly string[] = []): ReadSpec {
  return {
    collection: "hoa_members",
    filter: { organization: org, status: { _eq: "active" } },
    fields: [...DIRECTORY_FIELDS, ...RESIDENCY_LABEL_FIELDS, ...UNIT_FIELDS, ...extra],
    sort: ["first_name"],
    limit: -1,
  };
}

/** The `orgIds` query: a comma list or repeated keys, deduped, the page's community first. */
export function askedCommunities(orgId: string, value: unknown): string[] {
  const raw = (Array.isArray(value) ? value : [value]).flatMap((v) => (typeof v === "string" ? v.split(",") : []));
  const ids = [orgId, ...raw.map((s) => s.trim()).filter(Boolean)];
  return [...new Set(ids)].slice(0, MAX_COMMUNITIES);
}

/** A member row as it goes out: residency resolved, unit numbers, the links kept on the server. */
export function directoryMember({ units, ...m }: Record<string, any>, asOf = new Date()) {
  const links = (Array.isArray(units) ? units : []).filter((l) => l && isCurrentLink(l, asOf));
  links.sort((a, b) => Number(!!b.is_primary_unit) - Number(!!a.is_primary_unit));
  const numbers = [...new Set(links.map((l) => l?.unit_id?.unit_number).filter((n): n is string => !!n))];
  return {
    ...m,
    member_type: residencyLabel({ member_type: m.member_type, units })?.toLowerCase() ?? null,
    unit: numbers.join(", ") || null,
  };
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = requireOrgId(query.orgId);

  if (query.orgIds === undefined) {
    const { rows } = await readForArea(event, orgId, "directory", { directory: directorySpec({ _eq: orgId }) });
    return { members: ((rows.directory ?? []) as Array<Record<string, any>>).map((m) => directoryMember(m)) };
  }

  const asked = askedCommunities(orgId, query.orgIds);
  const read = await readBeforeGate(event, orgId, {
    directory: directorySpec({ _in: asked }, ["organization"]),
    communities: { collection: "hoa_organizations", filter: { id: { _in: asked } }, fields: ["id", "name"], limit: -1 },
  });
  // The other communities' standing, sent together: each one request, which
  // the gate below then answers from. A failed read just leaves the gate to
  // read as it always does.
  await Promise.all(asked.slice(1).map((o) => Promise.resolve().then(() => accessSnapshot(event, o)).catch(() => null)));

  // The page's community refuses as the one-community read does; the others
  // are dropped quietly.
  await requireAreaWork(event, orgId, "directory");
  const allowed = new Set([orgId]);
  for (const o of asked.slice(1)) {
    const ok = await requireAreaWork(event, o, "directory").then(
      () => true,
      (e: any) => {
        if (e?.statusCode === 403) return false;
        throw e;
      }
    );
    if (ok) allowed.add(o);
  }

  const rows = await read.rows();
  const orgOf = (v: unknown) => (typeof v === "string" ? v : ((v as { id?: string } | null)?.id ?? ""));
  const members = ((rows.directory ?? []) as Array<Record<string, any>>)
    .filter((m) => allowed.has(orgOf(m.organization)))
    .map((m) => directoryMember({ ...m, organization: orgOf(m.organization) }));
  const communities = asked
    .filter((o) => allowed.has(o))
    .map((id) => ({ id, name: ((rows.communities ?? []) as any[]).find((c) => c?.id === id)?.name ?? null }));
  return { members, communities };
});
