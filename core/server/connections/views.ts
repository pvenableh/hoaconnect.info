/**
 * The view log (docs/spec-connections.md, "The records": hoa_connection_views).
 *
 * `logConnectionView` writes ONE row before a route answers with access or
 * camera data, and a failed write fails the request: there is no unlogged
 * view. Every view is logged, an admin's included. Step 3's access and camera
 * routes call it after the adapter returns and before they answer.
 *
 * `user` is a plain M2O (not `user_created`), so the app token's create keeps
 * the person given here; no second write is needed.
 */
import { createItem } from "@directus/sdk";
import { connectionViewKindOf, viewSubjectOf, type ConnectionViewKind } from "#core/shared/connections/records";

export interface ConnectionViewInput {
  readonly orgId: string;
  readonly connectionId: string | null;
  /** Who looked. */
  readonly userId: string;
  readonly kind: ConnectionViewKind;
  /** The provider's event or camera id, if the view opened one. */
  readonly subject?: string | number | null;
}

export const VIEW_NOT_LOGGED_TEXT = "This couldn't be logged, so it isn't shown. Try again in a moment.";

/** Write the view row. Throws 503 `view_not_logged` when the write fails. */
export async function logConnectionView(input: ConnectionViewInput): Promise<void> {
  const kind = connectionViewKindOf(input.kind);
  if (!kind) throw new Error(`logConnectionView: unknown kind ${String(input.kind)}`);
  if (!input.orgId || !input.userId) throw new Error("logConnectionView: a view needs its community and its person");
  try {
    await getTypedDirectus().request(
      createItem("hoa_connection_views" as any, {
        organization: input.orgId,
        connection: input.connectionId ?? null,
        user: input.userId,
        kind,
        subject: viewSubjectOf(input.subject),
      } as any, { fields: ["id"] } as any)
    );
  } catch (e) {
    console.error(`[connections] view not logged (${kind}):`, (e as Error)?.message ?? e);
    throw createError({ statusCode: 503, statusMessage: VIEW_NOT_LOGGED_TEXT, data: { reason: "view_not_logged" } });
  }
}
