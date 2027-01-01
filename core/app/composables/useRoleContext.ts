/**
 * useRoleContext — the caller's RoleContext for the selected org, from
 * GET /api/org/role-context (docs/spec-role-context.md). Cached per org in
 * useState, so every caller shares one fetch. The same response carries the
 * actor hats and capabilities that useCapabilities exposes.
 *
 * Enforcement still lives server-side — this only decides what chrome to show.
 */
import { effectScope } from "vue";
import type { AddressOf } from "./useScreenOrgId";
import type { AiSurface } from "#core/shared/ai/access";
import type { Actor, Capability } from "#core/shared/permissions";
import type { PinnedPage } from "#core/shared/nav/page-entries";
import {
  resolveRoleContext,
  type RoleBoardTerm,
  type RoleContext,
  type RoleMembership,
} from "#core/shared/roles/role-context";

interface RoleContextState {
  orgId: string | null;
  /** Whose context this is: signing in as someone else in the same tab reloads it (4.6). */
  userId?: string | null;
  context: RoleContext | null;
  actors: Actor[];
  capabilities: Capability[];
  /** A tenant's: ever charged here (the dock's Payments). Null for anyone else, or unknown. */
  billed: boolean | null;
  /**
   * The member nav's pages (docs/spec-pages.md, "Nav"): how many the pages
   * list holds for this caller, and their pinned pages. Null until loaded.
   */
  pages: { listed: number; pinned: PinnedPage[] } | null;
  /** The AI surfaces this person may use (useAiAccess). Null until loaded. */
  ai: Record<AiSurface, boolean> | null;
  /** A past books helper grant that holds now (PB.11): the nav offers Past Years. */
  pastHelper?: { level: string; expiresAt: string | null } | null;
  /** A right over the books here (docs/spec-month-close.md §7), so the nav offers Finances. */
  booksGrant?: boolean;
  loaded: boolean;
}

// One fetch per org at a time, and one org-change watcher, however many
// components ask (client only: module state on the server is shared across
// requests).
const inflight = new Map<string, Promise<void>>();
let watching = false;
// The community and person last asked about (client only). An answer for any
// other came too late: it must not replace the context of the community on screen.
let wanted = "";

/** `at`: route middleware passes its `to` (see useScreenOrgId). */
export const useRoleContext = (at?: AddressOf) => {
  const selectedOrgId = useScreenOrgId(at);
  // Forwards the session cookie during SSR, so route middleware can load the
  // context on the server too (a bare $fetch there is anonymous and 401s).
  const requestFetch = useRequestFetch();
  const state = useState<RoleContextState>("orgRoleContext", () => ({
    orgId: null,
    context: null,
    actors: [],
    capabilities: [],
    billed: null,
    pages: null,
    ai: null,
    loaded: false,
  }));

  // The signed-in user: the cache is theirs, not the tab's. Without this a
  // sign-out and sign-in kept the last person's capabilities until a reload,
  // so the home stack asked for money approvals the new user is refused (4.6).
  const session = useUserSession();
  const userIdOf = () => {
    const u = session.user.value as { id?: unknown } | null;
    return u?.id != null ? String(u.id) : null;
  };

  const fetchOnce = async (orgId: string) => {
    const userId = userIdOf();
    const late = () => userIdOf() !== userId || (!import.meta.server && wanted !== `${orgId}:${userId ?? ""}`);
    try {
      const res = await requestFetch<{
        context: RoleContext;
        actors: Actor[];
        capabilities: Capability[];
        billed?: boolean | null;
        pages?: { listed: number; pinned: PinnedPage[] } | null;
        ai?: Record<AiSurface, boolean>;
        pastHelper?: { level: string; expiresAt: string | null } | null;
        booksGrant?: boolean;
      }>(
        "/api/org/role-context",
        { query: { orgId } }
      );
      // A late answer for someone who has since signed out is not the next person's.
      if (late()) return;
      state.value = {
        orgId,
        userId,
        context: res.context ?? null,
        actors: res.actors || [],
        capabilities: res.capabilities || [],
        billed: res.billed ?? null,
        pages: res.pages ?? null,
        ai: res.ai ?? null,
        pastHelper: res.pastHelper ?? null,
        booksGrant: res.booksGrant === true,
        loaded: true,
      };
    } catch (e) {
      console.error("[useRoleContext] load failed:", e);
      if (late()) return;
      state.value = { orgId, userId, context: null, actors: [], capabilities: [], billed: null, pages: null, ai: null, loaded: true };
    }
  };

  const load = async (force = false) => {
    const orgId = selectedOrgId.value;
    if (!orgId) return;
    // Per org and person: a fetch begun for the last person is never handed to the next.
    const key = `${orgId}:${userIdOf() ?? ""}`;
    if (!import.meta.server) {
      // A re-read after a save whose page was left: the next community's stands.
      if (force && wanted && !wanted.startsWith(`${orgId}:`)) return;
      wanted = key;
    }
    if (!force && state.value.loaded && state.value.orgId === orgId && (state.value.userId ?? null) === userIdOf()) return;
    if (import.meta.server) return fetchOnce(orgId);
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = fetchOnce(orgId).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  /** True once the context for the current org is loaded. */
  const ready = computed(() => state.value.loaded && state.value.orgId === selectedOrgId.value && (state.value.userId ?? null) === userIdOf());

  /** A route answered 403 with `why`: that surface is off until the next load. */
  const refuseAi = (orgId: string, surface: AiSurface) => {
    if (state.value.orgId !== orgId || !state.value.ai?.[surface]) return;
    state.value = { ...state.value, ai: { ...state.value.ai, [surface]: false } };
  };

  // Refetch when the active org changes. Detached: the watcher must outlive
  // whichever component happened to ask first. That is ai-refusal.client.ts,
  // at boot: a plugin's useRoute() is the app's, so this follows the address.
  if (import.meta.client && !watching) {
    watching = true;
    effectScope(true).run(() => {
      watch(selectedOrgId, () => void load());
      // Another person signed in (or out) in this tab: drop the last one's context, then load theirs.
      watch(userIdOf, (now, before) => {
        if (now === before) return;
        state.value = { orgId: null, userId: now, context: null, actors: [], capabilities: [], billed: null, pages: null, ai: null, loaded: false };
        if (now) void load(true);
      });
    });
  }

  // What is held counts only for the community on screen: the last one's hats
  // must not dress this one while its own are read, or when there are none.
  const mine = computed(() => (state.value.orgId === selectedOrgId.value ? state.value : null));

  return {
    context: computed(() => mine.value?.context ?? null),
    actors: computed(() => mine.value?.actors ?? []),
    capabilities: computed(() => mine.value?.capabilities ?? []),
    billed: computed(() => mine.value?.billed ?? null),
    pages: computed(() => mine.value?.pages ?? null),
    pastHelper: computed(() => mine.value?.pastHelper ?? null),
    booksGrant: computed(() => mine.value?.booksGrant === true),
    ai: computed(() => mine.value?.ai ?? null),
    /**
     * What is held, whichever community's. Only for a reader that checks
     * `held.orgId` itself because it runs in route middleware, where the
     * community on screen is still the one being left.
     */
    held: computed(() => state.value),
    refuseAi,
    ready,
    load,
  };
};

export interface ClientRoleIds {
  appAdmin?: string | null;
  hoaAdmin?: string | null;
  propertyManager?: string | null;
}

/**
 * Resolve the CACHED membership on the client, synchronously, with the same
 * resolver and the same rules the server uses (docs/spec-capability-nav.md,
 * "Client context"). useCurrentDomainAccess uses this until the server
 * context is loaded for the org on screen, and the server's from then on.
 *
 * The only difference left: a row read before `status` was in the cached
 * fields has none, and counts as active (today's behaviour) rather than as
 * over. The billing account is not in the cache, so `isAccountOwner` is false
 * here — ask useRoleContext().context for it.
 */
export function roleContextFromMembership(
  membership: RoleMembership | null | undefined,
  currentTerms: readonly RoleBoardTerm[],
  globalRoleId: string | null | undefined,
  roles: ClientRoleIds
): RoleContext {
  const row = membership ? { ...membership, status: membership.status ?? "active" } : null;
  const ctx = resolveRoleContext(row, currentTerms, null, {
    userId: null,
    globalRoleId,
    // The server's: App Admin by global role, HOA Admin by membership role.
    roles: {
      appAdmin: roles.appAdmin,
      propertyManager: roles.propertyManager,
      adminRoleIds: [roles.hoaAdmin],
    },
  });
  return { ...ctx, isAccountOwner: false };
}
