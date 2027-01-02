// composables/useSelectedOrg.ts
import type { HoaBoardMember } from "#core/types/directus";
import { platformMembership, viewsAsPlatformAdmin } from "#core/shared/roles/org-on-screen";
import { slugOf, useScreenOrg, type AddressOf } from "./useScreenOrgId";
import { RESIDENCY_LABEL_FIELDS, isRepresentative as representsOwner, residencyLabel, standingFor } from "#core/shared/members/residency";

/**
 * Composable to manage the currently selected organization
 * Handles users with multiple HOA memberships (e.g., property managers)
 * Now supports SSR by storing the selected org in the session
 *
 * Exposes permission helpers for:
 * - Role-based access (isAdmin, isMember)
 * - Member type (isOwner, isTenant)
 * - Board member status (isBoardMember, currentBoardTitle)
 */
/** A community's fields as a membership carries them (`organization.*`). */
const ORG_FIELDS = [
  "id",
  "name",
  "folder",
  "slug",
  "custom_domain",
  "domain_verified",
  "settings.logo",
  "settings.icon",
  "settings.header_image",
  // The org's forced workspace theme (classic | modern | luxury) — drives
  // the in-app nav surface + palette (see auth.vue / App/Sidebar.vue).
  "settings.theme",
  // Entitlement (own fields + parent billing_account, resolved up)
  ...entitlementFields(),
];

/** `at`: route middleware passes its `to` (see useScreenOrgId). */
export const useSelectedOrg = async (at?: AddressOf) => {
  // Capture Nuxt context IMMEDIATELY at the top, before any awaits
  const nuxtApp = useNuxtApp();
  const route = useRoute();
  // Forwards the request's cookies during SSR (global $fetch does not), so the
  // session read below actually sees the session.
  const requestFetch = useRequestFetch();

  const { user } = useDirectusAuth();
  const { list: listMembers } = useDirectusItems("hoa_members");
  const { list: listOrgs } = useDirectusItems("hoa_organizations");
  const config = useRuntimeConfig();
  // The community on screen: the address's under `/{slug}`, else the saved one.
  const screen = useScreenOrg(at);
  const slugNow = slugOf(at ?? route);

  // Store selected org ID - initialize from session during SSR, localStorage on client
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const isInitialized = useState<boolean>(
    "selectedOrgInitialized",
    () => false
  );

  // Track the last user ID we fetched for to prevent redundant fetches
  const lastFetchedUserId = useState<string | null>(
    "lastFetchedUserId",
    () => null
  );

  // Whose memberships the list holds, from the last read that worked; and how
  // many reads have failed since (org-slug-sync tries once more; the layout says so).
  const membershipsOf = useState<string | null>("membershipsOf", () => null);
  const readFailures = useState<number>("membershipReadFailures", () => 0);

  // Sync selected org to session (client-side only)
  const syncToSession = (orgId: string) => {
    // Only sync on client side - SSR doesn't have session cookies properly hydrated
    if (!import.meta.client) {
      return;
    }

    // Don't attempt to sync if user is not authenticated yet
    if (!user.value?.id) {
      console.warn(
        "[useSelectedOrg] Skipping session sync - user not authenticated yet"
      );
      return;
    }

    // Fire-and-forget - no need to await
    $fetch("/api/org/selected", {
      method: "POST",
      body: { orgId },
    }).catch((error: any) => {
      // During hydration, session might not be available yet - fail silently
      if (error?.statusCode === 401 || error?.status === 401) {
        console.warn(
          "[useSelectedOrg] Session not yet available for sync, will retry on next interaction"
        );
      } else {
        console.error("[useSelectedOrg] Failed to sync to session:", error);
      }
    });
  };

  // Fetch all organizations user has access to
  const {
    data: memberships,
    pending,
    refresh: refreshMemberships,
  } = await useAsyncData(
    "user-members",
    async () => {
      if (!user.value?.id) {
        console.warn(
          "[useSelectedOrg] No user ID found, skipping membership fetch"
        );
        return [];
      }

      // Skip redundant fetch if we already fetched for this user and have data
      const cachedData = nuxtApp.payload.data?.["user-members"];
      if (
        lastFetchedUserId.value === user.value.id &&
        // The list is this person's: while theirs is being read it is still the last one's.
        membershipsOf.value === user.value.id &&
        cachedData &&
        Array.isArray(cachedData) &&
        cachedData.length > 0
      ) {
        console.log(
          "[useSelectedOrg] Skipping fetch, already have data for user:",
          user.value.id
        );
        return cachedData;
      }

      console.log(
        "[useSelectedOrg] Fetching memberships for user:",
        user.value.id
      );
      lastFetchedUserId.value = user.value.id;

      try {
        // STEP 1: Initialize selected org from session (SSR) or localStorage (client)
        if (!selectedOrgId.value && !isInitialized.value) {
          // On client: prefer localStorage first
          if (import.meta.client) {
            const stored = localStorage.getItem("selectedOrgId");
            if (stored) {
              // Use runWithContext for state updates after potential async operations
              nuxtApp.runWithContext(() => {
                selectedOrgId.value = stored;
              });
              console.log(
                "[useSelectedOrg] Initialized from localStorage:",
                stored
              );
              // Sync to session for future SSR renders (fire-and-forget)
              syncToSession(stored);
            }
          } else {
            // On server (SSR): try to get from session
            try {
              const sessionOrg = await requestFetch("/api/org/selected");
              if (sessionOrg?.selectedOrgId) {
                nuxtApp.runWithContext(() => {
                  selectedOrgId.value = sessionOrg.selectedOrgId;
                });
                console.log(
                  "[useSelectedOrg] Initialized from session:",
                  selectedOrgId.value
                );
              }
            } catch {
              // Session not available during SSR is expected - this is normal, no action needed
              // Will be initialized from localStorage on client side or auto-selected
            }
          }
        }

        // STEP 2: Fetch memberships with subscription info, member type, and board member terms
        const result = await listMembers({
          fields: [
            "id",
            ...ORG_FIELDS.map((f) => `organization.${f}`),
            "role",
            // RoleContext needs it: an archived or inactive row carries no hats.
            "status",
            "member_type",
            // The unit links residencyFor() reads first (member_type is the fallback).
            ...RESIDENCY_LABEL_FIELDS,
            "manager_permissions",
            "board_member_terms.id",
            "board_member_terms.status",
            "board_member_terms.term_start",
            "board_member_terms.term_end",
            "board_member_terms.title",
          ],
          filter: {
            user: { _eq: user.value.id },
          },
          sort: ["organization.name"],
        });

        console.log("[useSelectedOrg] Memberships result:", result);

        // STEP 3: Auto-select first org if no org is selected yet
        if (
          !selectedOrgId.value &&
          result &&
          Array.isArray(result) &&
          result.length > 0
        ) {
          const firstOrg = result[0].organization?.id;
          if (firstOrg) {
            console.log(
              "[useSelectedOrg] Auto-selecting first organization:",
              firstOrg
            );

            // Wrap all state mutations in runWithContext
            nuxtApp.runWithContext(() => {
              selectedOrgId.value = firstOrg;

              // Sync to session and localStorage (fire-and-forget)
              syncToSession(firstOrg);
              if (import.meta.client) {
                localStorage.setItem("selectedOrgId", firstOrg);
              }
            });
          }
        }

        // STEP 3.5: When viewing an org by slug, the org you're LOOKING AT is
        // authoritative. If the user is a member of the slug org, make it the
        // selected org so the dashboard hero/data follow the dock (which already
        // gates on the slug org) — no more "1033's content with 605's dock".
        // Guarded on membership so browsing another org's public page never
        // hijacks the user's selection. (Client-side org navigation is kept in
        // sync by plugins/org-slug-sync.client.ts.)
        // Route middleware's own useRoute() is the page being left: `at` is the address.
        const slugParam = slugOf(at ?? route);
        if (slugParam && Array.isArray(result)) {
          const slugMembership = result.find(
            (m: any) => m?.organization?.slug === slugParam
          );
          const slugOrgId = slugMembership?.organization?.id;
          if (slugOrgId && selectedOrgId.value !== slugOrgId) {
            nuxtApp.runWithContext(() => {
              selectedOrgId.value = slugOrgId;
              syncToSession(slugOrgId);
              if (import.meta.client) {
                localStorage.setItem("selectedOrgId", slugOrgId);
              }
            });
          }
        }

        nuxtApp.runWithContext(() => {
          isInitialized.value = true;
          membershipsOf.value = user.value?.id ?? null;
          readFailures.value = 0;
        });

        return result || [];
      } catch (error) {
        console.error("[useSelectedOrg] Error fetching memberships:", error);
        readFailures.value += 1;
        // A re-read that fails takes nobody out of the page they are on: the
        // same person's last list stands. Never another person's.
        const held = nuxtApp.payload.data?.["user-members"];
        return membershipsOf.value === user.value?.id && Array.isArray(held) ? held : [];
      }
    },
    {
      watch: [user],
    }
  );

  // Load the address's community for a platform admin who is not a member of it:
  // a stand-in membership (core/shared/roles/org-on-screen.ts), never saved as
  // their selection. Should it fail there is no community on screen, not the last one.
  const loadStandIn = async () => {
    if (!slugNow || !viewsAsPlatformAdmin(screen.input())) return;
    try {
      const rows = (await listOrgs({ fields: ORG_FIELDS, filter: { slug: { _eq: slugNow } }, limit: 1 } as any)) as any[];
      const org = rows?.[0];
      if (!org) return;
      nuxtApp.runWithContext(() => {
        screen.standIns.value = { ...screen.standIns.value, [slugNow]: platformMembership(org, config.public.directusRoleAppAdmin as string) };
      });
    } catch (error) {
      console.error("[useSelectedOrg] Could not load the community on screen:", error);
    }
  };
  if (slugNow && !screen.standIns.value[slugNow]) await loadStandIn();

  // Get current organization details
  const currentOrg = screen.membership;

  // Get current role in selected org (returns role ID since we can't query role name from core collection)
  const currentRole = computed(() => currentOrg.value?.role || "Guest");

  // Get the actual role ID (handles both string and object role references)
  const actualRoleId = computed(() => {
    const roleId = currentOrg.value?.role;
    if (!roleId) return null;
    return typeof roleId === "string" ? roleId : roleId?.id;
  });

  // Check if current user is an admin in the selected organization
  // Admin access is granted to both App Administrators and HOA Admins
  const isAdmin = computed(() => {
    if (!actualRoleId.value) return false;
    // Check against both admin role types
    const adminRoles = [
      config.public.directusRoleAppAdmin, // App Administrator (c4903b32-db6f-4479-a627-55be7f328321)
      config.public.directusRoleHoaAdmin, // HOA Admin (38494e81-9b49-4c64-a197-fcb8097cd433)
      config.public.directusRoleAdmin, // Legacy fallback
    ].filter(Boolean);
    return adminRoles.includes(actualRoleId.value);
  });

  // Check if current user is a regular member (not admin) in the selected organization
  const isMember = computed(() => {
    if (!actualRoleId.value) return false;
    // Check against member role
    const memberRoles = [
      config.public.directusRoleMember, // HOA Member (558b04ed-fdcc-48c2-9cd0-977cccf988b9)
      config.public.directusRoleUser, // Legacy fallback
    ].filter(Boolean);
    return memberRoles.includes(actualRoleId.value);
  });

  // Check if user has any role in the organization (is authenticated member)
  const isOrgMember = computed(() => {
    return !!currentOrg.value?.role;
  });

  // Owner or tenant: the current unit link first, member_type as the fallback.
  // An owner's representative stands as an owner; name them with isRepresentative.
  const memberType = computed<"owner" | "tenant" | null>(() => standingFor(currentOrg.value as any));
  const isRepresentative = computed(() => representsOwner(currentOrg.value as any));
  /** "Owner's property manager": what to call them; null for anyone who is not a representative. */
  const representativeTitle = computed(() => (isRepresentative.value ? residencyLabel(currentOrg.value as any) : null));

  // Check if member is an owner
  const isOwner = computed(() => {
    return memberType.value === "owner";
  });

  // Check if member is a tenant
  const isTenant = computed(() => {
    return memberType.value === "tenant";
  });

  // Get active board member terms (published and within date range)
  const activeBoardTerms = computed<HoaBoardMember[]>(() => {
    const terms = currentOrg.value?.board_member_terms;
    if (!terms || !Array.isArray(terms)) return [];

    const now = new Date();
    return terms.filter((term: any) => {
      // Must be published status
      if (term.status !== "published") return false;

      // Check if term is active (between start and end dates)
      const startDate = term.term_start ? new Date(term.term_start) : null;
      const endDate = term.term_end ? new Date(term.term_end) : null;

      // If no start date, term hasn't started
      if (startDate && now < startDate) return false;

      // If end date exists and has passed, term is expired
      if (endDate && now > endDate) return false;

      return true;
    }) as HoaBoardMember[];
  });

  // Check if member is currently a board member
  const isBoardMember = computed(() => {
    return activeBoardTerms.value.length > 0;
  });

  // Get the highest-ranking board title (president > vice_president > secretary > treasurer > director)
  const currentBoardTitle = computed<string | null>(() => {
    const terms = activeBoardTerms.value;
    if (terms.length === 0) return null;

    // Priority order for board titles
    const titlePriority = [
      "president",
      "vice_president",
      "secretary",
      "treasurer",
      "director",
    ];

    // Find the highest-priority title
    for (const title of titlePriority) {
      const term = terms.find((t) => t.title === title);
      if (term) return term.title;
    }

    // Return first title if none match priority
    return terms[0]?.title || null;
  });

  // Format board title for display
  const boardTitleDisplay = computed<string | null>(() => {
    const title = currentBoardTitle.value;
    if (!title) return null;

    const displayNames: Record<string, string> = {
      president: "President",
      vice_president: "Vice President",
      secretary: "Secretary",
      treasurer: "Treasurer",
      director: "Director",
    };

    return displayNames[title] || title;
  });

  // Effective entitlement — resolves "up" to a parent billing_account when the
  // org belongs to one (agency / multi-property billing), else the org's own
  // fields. Self-billed orgs (the default) are unchanged.
  const effectiveEntitlement = computed(() =>
    resolveEntitlement(currentOrg.value?.organization as any)
  );

  // Check if current organization is a free account (bypasses subscription checking)
  const isFreeAccount = computed(() => effectiveEntitlement.value.is_free_account);

  // Effective subscription status (own or inherited from the billing account)
  const effectiveStatus = computed(() => effectiveEntitlement.value.subscription_status);

  // The single gate: may the current org use the app right now?
  const isEntitled = computed(() => effectiveEntitlement.value.isEntitled);

  // Set selected organization
  const setOrganization = async (orgId: string) => {
    selectedOrgId.value = orgId;

    // Store in localStorage (client-side)
    if (import.meta.client) {
      localStorage.setItem("selectedOrgId", orgId);
    }

    // Store in session (fire-and-forget)
    syncToSession(orgId);

    console.log("[useSelectedOrg] Organization set to:", orgId);
  };

  // Wrapper for refreshMemberships that clears the cache check first
  const forceRefreshMemberships = async () => {
    // Reset the cache check to force a fresh fetch
    lastFetchedUserId.value = null;
    await refreshMemberships();
    await loadStandIn();
  };

  return {
    // The community on screen: the address's (or null) under `/{slug}`, else the saved selection.
    selectedOrgId: screen.orgId,
    currentOrg,
    // The saved selection, whatever the address. Only for moving it or naming the person's own community.
    savedOrgId: screen.savedOrgId,
    savedOrg: screen.savedOrg,
    currentRole,
    memberships: computed(() => memberships.value || []),
    setOrganization,
    refreshMemberships: forceRefreshMemberships,
    /** Membership reads that failed since the last one that worked. */
    readFailures,
    hasMultipleOrgs: computed(
      () =>
        (Array.isArray(memberships.value) ? memberships.value.length : 0) > 1
    ),
    isLoading: pending,
    // Role checking helpers (HOA Admin vs HOA Member)
    isAdmin,
    isMember,
    isOrgMember,
    // Member type helpers (owner vs tenant)
    memberType,
    isOwner,
    isTenant,
    isRepresentative,
    representativeTitle,
    // Board member helpers
    isBoardMember,
    activeBoardTerms,
    currentBoardTitle,
    boardTitleDisplay,
    // Free account (bypasses subscription checking)
    isFreeAccount,
    // Effective entitlement (resolves up to a parent billing_account when set)
    effectiveEntitlement,
    effectiveStatus,
    isEntitled,
  };
};
