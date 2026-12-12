/**
 * Who a request can be assigned to (docs/plan-ux-rollout.md W7.1): the
 * community's admins and property managers, and its seated board, each with an
 * app login. One list for the queue's person sheet, the board's drag-to-person
 * strip and the assign route's check, so the three cannot disagree.
 *
 * Both reads ride in one batch (with the caller's access snapshot on the
 * routes), and they are made only when someone opens the sheet or assigns.
 */
import type { ReadSpec } from "#core/server/utils/directus-graphql";

export interface Assignee {
  id: string;
  name: string;
  /** "Admin", "Manager" or "Board". */
  role: string;
}

export function assigneeSpecs(orgId: string, roles: { admin: string | null; manager: string | null }): Record<"as_staff" | "as_board", ReadSpec> {
  const roleIds = [roles.admin, roles.manager].filter(Boolean) as string[];
  return {
    as_staff: {
      collection: "hoa_members",
      filter: {
        organization: { _eq: orgId },
        status: { _eq: "active" },
        user: { _nnull: true },
        role: { _in: roleIds.length ? roleIds : ["-"] },
      },
      fields: ["id", "user", "role", "first_name", "last_name"],
      limit: 200,
    },
    as_board: {
      collection: "hoa_board_members",
      filter: {
        status: { _eq: "published" },
        hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } },
      },
      fields: ["id", "term_start", "term_end", "hoa_member.user", "hoa_member.first_name", "hoa_member.last_name"],
      limit: 200,
    },
  };
}

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));
const nameOf = (m: any) => [m?.first_name, m?.last_name].filter(Boolean).join(" ").trim();

/** The people, one row per login, by name; an admin who also sits on the board reads "Admin". */
export function assigneesFrom(
  rows: { as_staff?: any[]; as_board?: any[] },
  roles: { admin: string | null; manager: string | null },
  now: Date = new Date()
): Assignee[] {
  const out = new Map<string, Assignee>();
  for (const m of rows.as_staff ?? []) {
    const user = idOf(m.user);
    if (!user) continue;
    const role = idOf(m.role) === roles.admin ? "Admin" : "Manager";
    const was = out.get(user);
    if (!was || (was.role !== "Admin" && role === "Admin")) out.set(user, { id: user, name: nameOf(m) || "Staff", role });
  }
  const iso = now.toISOString();
  for (const t of rows.as_board ?? []) {
    if (t.term_start && t.term_start > iso) continue;
    if (t.term_end && t.term_end < iso) continue;
    const user = idOf(t.hoa_member?.user);
    if (!user || out.has(user)) continue;
    out.set(user, { id: user, name: nameOf(t.hoa_member) || "Board member", role: "Board" });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function assigneeRoles(): { admin: string | null; manager: string | null } {
  const pub = useRuntimeConfig().public as Record<string, unknown>;
  return {
    admin: (pub.directusRoleHoaAdmin as string) || null,
    manager: (pub.directusRolePropertyManager as string) || null,
  };
}
