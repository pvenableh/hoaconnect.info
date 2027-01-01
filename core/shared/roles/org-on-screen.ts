/**
 * The community a page works on when the address names one the user does not
 * belong to.
 *
 * A member of several communities has their selection follow the address
 * (useSelectedOrg STEP 3.5). The platform's App Administrator may open any
 * community's pages without a membership; before this, their pages kept the
 * saved selection, so `/payments-test/admin/...` read and wrote another
 * community's data. For them the community in the address wins for as long as
 * they are on it; the saved selection is left alone. Anyone else who is not a
 * member gets nothing here (the route middleware sends them away as before).
 */

export interface OrgOnScreenInput {
  /** `route.params.slug`, or null off a community's address. */
  slug: string | null | undefined;
  /** The user's memberships (each with `organization.slug`). */
  memberships: ReadonlyArray<{ organization?: { slug?: string | null } | null } | null> | null | undefined;
  /** The user's global Directus role id. */
  globalRoleId: string | null | undefined;
  /** `config.public.directusRoleAppAdmin`. */
  appAdminRoleId: string | null | undefined;
}

/** Whether the address's community should be loaded for this user as a platform admin. */
export function viewsAsPlatformAdmin(input: OrgOnScreenInput): boolean {
  const slug = input.slug ? String(input.slug) : "";
  if (!slug || !input.appAdminRoleId || input.globalRoleId !== input.appAdminRoleId) return false;
  return !(input.memberships ?? []).some((m) => m?.organization?.slug === slug);
}

/**
 * The stand-in membership a platform admin works under on a community they do
 * not belong to: the App Administrator role, no unit, no board seat.
 */
export function platformMembership<O extends { id: string }>(org: O, appAdminRoleId: string) {
  return {
    id: `platform:${org.id}`,
    organization: org,
    role: appAdminRoleId,
    status: "active",
    member_type: null,
    board_member_terms: [] as unknown[],
    manager_permissions: null,
  };
}

/** The membership to use for the page: the platform stand-in when it matches the address, else null. */
export function orgOnScreen<M extends { organization?: { slug?: string | null } | null }>(
  input: OrgOnScreenInput & { viewed: M | null | undefined }
): M | null {
  if (!viewsAsPlatformAdmin(input)) return null;
  return input.viewed && input.viewed.organization?.slug === input.slug ? input.viewed : null;
}

/**
 * The membership to use under a community's address: the user's own there, else
 * the platform stand-in, else null. Never another community's.
 */
export function membershipAtAddress<M extends { organization?: { slug?: string | null } | null }>(
  input: Omit<OrgOnScreenInput, "memberships"> & { memberships: readonly (M | null)[] | null | undefined; viewed: M | null | undefined }
): M | null {
  if (!input.slug) return null;
  return (input.memberships ?? []).find((m) => m?.organization?.slug === input.slug) ?? orgOnScreen(input);
}
