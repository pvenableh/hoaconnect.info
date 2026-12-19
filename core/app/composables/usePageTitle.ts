import { nextTitleCollapsed } from "#core/shared/nav/title-collapse";

/**
 * usePageTitle — the page title as SHELL state, not page markup (Earnest's
 * AppHeader → AppHeaderOutlet, ported).
 *
 * `<AppPageHeader>` used to draw the header inside each page, so every
 * navigation destroyed it with the page and built a new one: the title slid
 * out with the old page and back in with the new one, and there was no
 * element that survived to hand the title to the Nav when you scrolled.
 *
 * Now `<AppPageHeader>` REGISTERS {title, blurb, kicker, backTo} here and
 * teleports its `#actions` / `#meta` slots into `<AppHeaderOutlet>`, which the
 * workspace layout (layouts/auth.vue) mounts once, above `<main>`. The outlet
 * outlives every navigation, so the title changes in place while the page
 * slides; and once it scrolls under the Nav, the Nav's centre carries a compact
 * copy (`collapsed`, set by useTitleCollapse) and the Nav earns its hairline.
 *
 * ⚠️ THE OUTLET CANNOT SERVER-RENDER THE TITLE. Vue SSR renders the layout's
 * outlet BEFORE the `<slot />` holding the page that registers into it, so the
 * server always emits an empty outlet. AppPageHeader therefore renders itself
 * INLINE on the server and through hydration, and hands off to the outlet on
 * mount — at the same position, so a cold load does not jump. A client-side
 * navigation (the common case) registers straight away and never draws inline.
 *
 * ⚠️ A stale title is cleared on Nuxt's `page:finish`, NOT by comparing the
 * stored path to the live route on every render. `<NuxtPage>` transitions
 * `out-in`, so between routes the old page has gone and the new one has not
 * mounted, and a path comparison is false for that whole window — the title
 * would blank and reappear on every navigation. `page:finish` fires once the
 * incoming page has rendered, by which time its header has registered if it
 * has one; a title still holding the previous path then really is stale.
 */

export interface PageTitleState {
  /** The page's name — the shell's one `type-display`. */
  title: string | null;
  /** The line under it (AppPageHeader's `description`). */
  blurb: string | null;
  /** The small line above it (AppPageHeader's `eyebrow`). */
  kicker: string | null;
  backTo: string | null;
  backLabel: string | null;
  /** The route that registered this title. */
  path: string;
}

function emptyState(): PageTitleState {
  return { title: null, blurb: null, kicker: null, backTo: null, backLabel: null, path: "" };
}

export function usePageTitle() {
  const route = useRoute();
  const state = useState<PageTitleState>("page-title", emptyState);

  /** The large title has scrolled under the Nav; the Nav carries it now. */
  const collapsed = useState<boolean>("page-title-collapsed", () => false);

  /**
   * Whether a shell is rendering an outlet. AppPageHeader renders itself
   * inline when nothing is listening, so a page in a layout without one (the
   * account page) keeps its header instead of silently losing it.
   */
  const hasOutlet = useState<boolean>("page-title-outlet", () => false);

  const visible = computed(() => !!state.value.title);

  /**
   * A back target registered WITHOUT a title: `<BackLink>` on a detail page
   * whose header is its own (requests) or not drawn yet (loading, not found).
   * The Nav's back capsule reads the title's `backTo` first, then this. Keyed
   * by path, and cleared with a stale title, so it never outlives its page.
   */
  const pageBack = useState<{ to: string; label: string; path: string } | null>("page-back", () => null);

  function setPageBack(to: string, label: string) {
    pageBack.value = { to, label, path: route.path };
  }

  function clearPageBack(to?: string) {
    if (!to || pageBack.value?.to === to) pageBack.value = null;
  }

  /**
   * ⚠️ Writes the WHOLE record rather than merging into the previous one: the
   * caller runs this from a `watchEffect`, and a merge would read `state.value`
   * inside that effect, making it depend on the ref it writes — an infinite
   * re-run Vue only stops at its recursion ceiling.
   */
  function setPageTitle(next: Omit<PageTitleState, "path">) {
    state.value = { ...next, path: route.path };
  }

  function clearPageTitle() {
    state.value = emptyState();
  }

  /**
   * Drop a title the incoming page did not claim. Registered by the outlet
   * for its lifetime; returns the unregister so a remounted outlet (a trip
   * through another layout) does not stack a second hook.
   */
  function watchForStaleTitle(): () => void {
    const nuxtApp = useNuxtApp();
    return nuxtApp.hook("page:finish", () => {
      if (state.value.path && state.value.path !== route.path) clearPageTitle();
      if (pageBack.value && pageBack.value.path !== route.path) pageBack.value = null;
    });
  }

  return {
    pageTitle: state,
    collapsed,
    hasOutlet,
    visible,
    pageBack,
    setPageTitle,
    clearPageTitle,
    setPageBack,
    clearPageBack,
    watchForStaleTitle,
  };
}

/**
 * The page's way back: the title's `backTo`, else a `<BackLink>`'s, and only
 * in the workspace (an outlet listening). The top bar's back capsule shows it
 * (App/Nav.vue) and the phone's edge swipe goes to it (useEdgeSwipeBack).
 */
export function useBackTarget() {
  const { pageTitle, pageBack, hasOutlet } = usePageTitle();
  const route = useRoute();
  return computed<{ to: string; label: string } | null>(() => {
    if (!hasOutlet.value) return null;
    if (pageTitle.value.backTo) return { to: pageTitle.value.backTo, label: pageTitle.value.backLabel || "Back" };
    const b = pageBack.value;
    return b && b.path === route.path ? { to: b.to, label: b.label } : null;
  });
}

/**
 * useTitleCollapse — flips `collapsed` as the page scrolls under the sticky
 * chrome. Mounted once, by the workspace layout.
 *
 * Earnest's thresholds (core/shared/nav/title-collapse.ts): the title rolls
 * into the bar past 28px and hands back within 12px of the top. The workspace
 * scrolls the WINDOW (unlike Earnest's shell, whose `<main>` is the scroller),
 * so this listens there.
 */
export function useTitleCollapse() {
  const { collapsed } = usePageTitle();
  const route = useRoute();
  let frame = 0;

  function measure() {
    frame = 0;
    collapsed.value = nextTitleCollapsed(collapsed.value, window.scrollY);
  }

  function onScroll() {
    if (!frame) frame = requestAnimationFrame(measure);
  }

  onMounted(() => {
    window.addEventListener("scroll", onScroll, { passive: true });
    measure();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("scroll", onScroll);
    if (frame) cancelAnimationFrame(frame);
  });

  // A new page starts at the top, so the chrome hands the title back.
  watch(
    () => route.path,
    () => {
      collapsed.value = false;
    }
  );

  return { collapsed };
}
