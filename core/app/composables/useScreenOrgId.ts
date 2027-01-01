/**
 * Which community the page on screen is about. Every composable and component
 * that reads or writes one community's data takes the id from here.
 *
 * Under `/{slug}/...` it is the address's community, or none: an account with
 * no membership there (and no platform stand-in) gets null, never the community
 * it used last. Off a community's address it is the saved selection.
 *
 * Do not read `useState("selectedOrgId")` for this: that is the SAVED selection,
 * which trails the address (a page sets up before org-slug-sync moves it) and
 * does not follow it at all for a platform admin. On 2027-01-01
 * `/payments-test/admin/past-years` held another community's books that way.
 *
 * `at`: route middleware passes its `to`. useRoute() there is still the page
 * being left. A page gets its own route from useRoute(), so a page on its way
 * out keeps its own community.
 */
import { membershipAtAddress } from "#core/shared/roles/org-on-screen";

export interface AddressOf {
  params: { slug?: string | string[] };
}

/** `params.slug`, or null off a community's address. */
export const slugOf = (at: AddressOf): string | null => (at.params?.slug ? String(at.params.slug) : null);

export function useScreenOrg(at?: AddressOf) {
  const route = (at ?? useRoute()) as AddressOf;
  const config = useRuntimeConfig();
  const { user } = useUserSession();
  const savedOrgId = useState<string | null>("selectedOrgId", () => null);
  // Stand-in memberships of a platform admin, by slug (useSelectedOrg loads them).
  const standIns = useState<Record<string, any>>("platformViewedOrgs", () => ({}));
  const { data: memberships } = useNuxtData<any[]>("user-members");

  const list = computed<any[]>(() => (Array.isArray(memberships.value) ? memberships.value : []));
  const savedOrg = computed<any | null>(() => (savedOrgId.value && list.value.find((m) => m?.organization?.id === savedOrgId.value)) || null);

  /** What the address rule needs, now. */
  const input = (slug = slugOf(route)) => {
    const role = (user.value as any)?.role;
    return {
      slug,
      memberships: list.value,
      globalRoleId: ((typeof role === "object" && role !== null ? role.id : role) ?? null) as string | null,
      appAdminRoleId: (config.public.directusRoleAppAdmin as string | undefined) ?? null,
    };
  };

  /** The membership the page works under, or null. */
  const membershipAt = (slug: string | null) =>
    slug ? membershipAtAddress({ ...input(slug), viewed: standIns.value[slug] }) : savedOrg.value;
  const membership = computed<any | null>(() => membershipAt(slugOf(route)));
  /** The community of an address other than this one (a page being opened). */
  const orgIdAt = (to: AddressOf): string | null => {
    const slug = slugOf(to);
    return slug ? (membershipAt(slug)?.organization?.id ?? null) : savedOrgId.value;
  };
  const orgId = computed<string | null>(() => orgIdAt(route));

  return { orgId, membership, orgIdAt, savedOrgId, savedOrg, standIns, input };
}

export const useScreenOrgId = (at?: AddressOf) => useScreenOrg(at).orgId;

/**
 * A `useAsyncData` key that is this community's own. Nuxt shares one entry per
 * key, its reader included, until the last page using it is gone: under one
 * bare key, `/b/spaces` opened from `/a/spaces` starts from A's rows and reads
 * with A's reader.
 */
export const useScreenKey = (name: string) => `${name}:${slugOf(useRoute() as AddressOf) ?? ""}`;
