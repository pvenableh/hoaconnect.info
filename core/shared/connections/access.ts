/**
 * Who may set up connections and who may see what they read
 * (docs/spec-connections.md, "Who sees what"; Decided 3).
 *
 *   set up   admin only: add, change credentials, test, pause, delete a
 *            connection, and read the audit. Credentials are write-only.
 *   see      admin, or whoever works the `security` area (a manager with the
 *            grant, a helper or committee holding it): door activity, entry
 *            photos, people, doors, cameras, snapshots and live view.
 *   board    a board seat alone does neither.
 *   members  see nothing of connections, including whether one exists: every
 *            route answers them 404.
 *
 * Both need an ACTIVE membership: a pending, inactive or archived row may keep
 * the admin hat (role context) but opens no door photo. This is stricter than
 * pages and ideas, whose edit tests ignore `active`, because what is behind
 * this gate is other people's movements.
 *
 * Every view is logged, an admin's included (the route's job).
 *
 * Pure: no Directus, no H3.
 */
import type { RoleContext } from "../roles/role-context";

/** The caller as connections see them, in ONE community. */
export interface ConnectionViewer {
  /** Holds an ACTIVE membership here. */
  readonly active: boolean;
  readonly admin: boolean;
  /** Works the `security` area (manager grant, helper or committee). */
  readonly security: boolean;
}

/** No session, or no membership here. */
export const NO_CONNECTION_VIEWER: ConnectionViewer = Object.freeze({ active: false, admin: false, security: false });

export function connectionViewerOf(ctx: RoleContext | null): ConnectionViewer {
  if (!ctx) return NO_CONNECTION_VIEWER;
  return {
    active: ctx.active,
    admin: ctx.hats.admin,
    security: ctx.areas.security?.canWork === true,
  };
}

/** Add, change, test, pause and delete connections; read the audit. */
export function canSetUpConnections(viewer: ConnectionViewer): boolean {
  return viewer.active && viewer.admin;
}

/** See door activity, photos, people, doors, cameras, snapshots and live view. */
export function canSeeConnectionData(viewer: ConnectionViewer): boolean {
  return viewer.active && (viewer.admin || viewer.security);
}

/**
 * Whether the caller may learn that connections exist at all. Anyone who may
 * neither set up nor see gets 404 from every connections route, never 403.
 */
export function knowsOfConnections(viewer: ConnectionViewer): boolean {
  return canSetUpConnections(viewer) || canSeeConnectionData(viewer);
}
