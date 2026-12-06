// The one place the app asks how wide the window is and what is pointing at it
// (docs/plan-apple-platform-direction.md §4 and session 4). Classes and queries
// live in #core/shared/layout/width-class; this file only listens.
//
// The refs are module-level, shared by every caller, with one set of
// listeners for the life of the tab. Per-component `matchMedia` copies drifted
// (three sites, three lines: 639, 767 and 768) and each tore down with its own
// component.
//
// SSR has no viewport and says `wide` and `fine`. Attaching during hydration
// would patch class bindings that Vue then treats as a hydration mismatch and
// silently keeps at the server's value, so a caller set up during hydration
// waits for Nuxt's `app:suspense:resolve` (hydration done) and a macrotask
// past it. Earnest waits one animation frame after mount instead, which never
// comes in a background tab. A caller set up later (a sheet, anything under
// <ClientOnly>) attaches in setup, so it renders the right presentation on its
// first frame.

import { shallowRef, type Ref } from "vue";
import {
  COMPACT_QUERY,
  INSPECTOR_QUERY,
  POINTER_COARSE_QUERY,
  POINTER_FINE_QUERY,
  WIDE_QUERY,
  pointerFor,
  widthClassFor,
  type PointerKind,
  type WidthClass,
} from "#core/shared/layout/width-class";

const widthClass: Ref<WidthClass> = shallowRef("wide");
// False until the window has been read (the server, and during hydration).
const measured: Ref<boolean> = shallowRef(false);
const pointer: Ref<PointerKind> = shallowRef("fine");
// SSR says false: the stack is client-only, and a modal first frame that then
// docks is safer than a docked one that pads a phone's page.
const inspector: Ref<boolean> = shallowRef(false);

let attached = false;
let readNow: (() => void) | null = null;

function attach() {
  if (attached || !import.meta.client || typeof window.matchMedia !== "function") return;
  attached = true;

  const compact = window.matchMedia(COMPACT_QUERY);
  const wide = window.matchMedia(WIDE_QUERY);
  const large = window.matchMedia(INSPECTOR_QUERY);
  const syncWidth = () => {
    widthClass.value = widthClassFor(compact.matches, wide.matches);
    inspector.value = large.matches;
  };
  compact.addEventListener("change", syncWidth);
  wide.addEventListener("change", syncWidth);
  large.addEventListener("change", syncWidth);

  const fine = window.matchMedia(POINTER_FINE_QUERY);
  const coarse = window.matchMedia(POINTER_COARSE_QUERY);
  const syncPointer = () => (pointer.value = pointerFor(fine.matches, coarse.matches));
  fine.addEventListener("change", syncPointer);
  coarse.addEventListener("change", syncPointer);

  readNow = () => {
    syncWidth();
    syncPointer();
  };
  readNow();
  measured.value = true;
}

/**
 * Read the window now instead of trusting the last `change` event. For a
 * surface that decides its shape at the moment it opens (the sheet): once, at
 * 375 after a resize from 820, the sheet still came up as the dialog until a
 * reload, though `matchMedia` already said compact (session 6, not reproduced;
 * either the event or the attach was missed). `.matches` is always current, so
 * the opener asks it directly. Never during hydration: a class binding patched
 * then is kept at the server's value.
 */
function refresh() {
  if (!import.meta.client || useNuxtApp().isHydrating) return;
  if (attached) readNow?.();
  else attach();
}

export function useWidthClass() {
  if (import.meta.client && !attached) {
    const nuxtApp = useNuxtApp();
    if (nuxtApp.isHydrating) nuxtApp.hooks.hookOnce("app:suspense:resolve", () => void setTimeout(attach, 0));
    else attach();
  }

  return {
    /** compact < 640 · regular 640–1023 · wide ≥ 1024. SSR says `wide`. */
    widthClass,
    measured,
    /** Primary pointer: fine (mouse, trackpad) · coarse (touch) · none. SSR says `fine`. */
    pointer,
    isCompact: computed(() => widthClass.value === "compact"),
    /** ≥ 1280: room for the slide-over to dock beside the list. SSR says false. */
    inspector,
    /** Re-read the window now (see `refresh`). */
    refresh,
  };
}
