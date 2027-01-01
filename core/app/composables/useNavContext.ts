/**
 * useNavContext — the NavContext for the org being VIEWED, and the layout it
 * gets (docs/spec-capability-nav.md). Every nav surface and the nav-gate
 * middleware read the registry through this, so they all ask the same question.
 *
 * Synchronous: route middleware and the shell render before any fetch. Admin,
 * areas and residency come from useCurrentDomainAccess (the resolver over the
 * cached membership, or the server context once loaded). Capabilities and the
 * manager hat need the server context; until it arrives for this org they are
 * empty, so a board seat's Money slot appears when it lands. `ready()` loads it.
 */
import { managersMayGrantHelpers } from "#core/shared/bank/past-helpers";
import type { Capability } from "#core/shared/permissions";
import { AREA_KEYS, type AreaKey } from "#core/shared/transition/grants";
import {
  appPagesFor,
  layoutFor,
  phoneAppSlots,
  previewContext,
  type CommunityState,
  type NavContext,
  type NavLayoutId,
} from "#core/shared/nav/registry";
import { pinnedPageEntries } from "#core/shared/nav/page-entries";

export function useNavContext() {
  const route = useRoute();
  const access = useCurrentDomainAccess();
  const { isEnabled } = useModules();
  const { activeHoa } = useActiveHoa();
  const { isPreviewingMember } = useViewAs();
  const role = useRoleContext();

  const isOnOrgPage = computed(() => !!route.params.slug);

  // The server context counts only for the org on screen: the selected org can
  // lag behind the slug for a visitor who is not a member here.
  const server = computed(() => {
    const ctx = role.held.value.context;
    return ctx && ctx.orgId && ctx.orgId === access.currentDomainOrgId.value ? ctx : null;
  });
  const capabilities = computed<Capability[]>(() => (server.value ? role.held.value.capabilities : []));
  // Messages (the header's old `showChat`): admins, board seats, and anyone
  // invited into a channel here. Nav.vue refreshes the membership lookup.
  const { hasChannelMembership } = useChannelAccess();

  const base = computed<NavContext>(() => ({
    admin: access.isAdminOfCurrentDomain.value,
    capabilities: capabilities.value,
    canWork: (k: AreaKey) => access.canWorkArea(k),
    residency: access.currentDomainResidency.value,
    isEnabled,
    orgFlag: (flag: string) => (activeHoa.value as Record<string, unknown> | null)?.[flag] !== false,
    billed: server.value ? role.held.value.billed : null,
    // The community's pages (docs/spec-pages.md, "Nav"): the list's entry and
    // the pinned pages ride on the server context.
    pagesListed: server.value && role.held.value.pages ? role.held.value.pages.listed > 0 : null,
    pinnedPages: server.value && role.held.value.pages ? pinnedPageEntries(role.held.value.pages.pinned) : [],
    chat:
      access.isAdminOfCurrentDomain.value ||
      access.isBoardMemberOfCurrentDomain.value ||
      hasChannelMembership.value,
    // A past books helper (PB.11): Past Years while the grant holds.
    pastHelper: server.value ? !!role.held.value.pastHelper : null,
    // A right over the books (docs/spec-month-close.md §7): Finances for an accountant or a manager with the billing grant.
    booksGrant: server.value ? !!role.held.value.booksGrant : null,
    // A property manager the board lets manage helpers (PB.11a).
    pastManager: server.value ? server.value.hats.manager && managersMayGrantHelpers(activeHoa.value?.modules) : null,
  }));

  const previewing = computed(() => isPreviewingMember.value && base.value.admin);
  /** What the person can do here; an admin previewing gets the member's view. */
  const ctx = computed<NavContext>(() => (previewing.value ? previewContext(base.value) : base.value));

  const managerHat = computed(
    () => !previewing.value && (server.value ? server.value.hats.manager : access.hasManagerHat.value)
  );
  const anyArea = computed(() => AREA_KEYS.some((k) => ctx.value.canWork(k)));
  // Areas held as a helper or committee member (docs/spec-delegation.md): the
  // server context's `helps`. A person who works only those keeps the member dock.
  const helps = computed<readonly AreaKey[]>(() => (server.value?.helps ?? []) as AreaKey[]);
  const helperOnly = computed(
    () => anyArea.value && AREA_KEYS.every((k) => !ctx.value.canWork(k) || helps.value.includes(k))
  );

  // Setting up or running (docs/plan-operate-first-ux.md §3.1). `launched_at`
  // rides on the admin's copy of the org (/api/hoa/find adds it with the other
  // admin-only fields, `admin_view`); without that copy the state is unknown and
  // reads as running, which is today's layout.
  const state = computed<CommunityState | null>(() => {
    const org = activeHoa.value as { admin_view?: boolean; launched_at?: string | null } | null;
    if (!org?.admin_view) return null;
    return org.launched_at ? "running" : "setting_up";
  });

  const layout = computed<NavLayoutId>(() =>
    layoutFor({
      admin: ctx.value.admin,
      anyArea: anyArea.value,
      helperOnly: helperOnly.value,
      previewing: previewing.value,
      state: state.value,
    })
  );

  /** The rail's apps and their pages: only on an org page. */
  const appPages = computed(() =>
    isOnOrgPage.value ? appPagesFor(layout.value, ctx.value, { managerHat: managerHat.value }) : []
  );
  const phoneApps = computed(() => phoneAppSlots(layout.value, appPages.value.map((a) => a.app.id)));

  /** Load the server context (capabilities, the hat) for the selected org. */
  const ready = () => role.load();

  return { isOnOrgPage, ctx, layout, state, appPages, phoneApps, managerHat, anyArea, previewing, ready };
}
