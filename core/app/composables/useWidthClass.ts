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
  POINTER_COARSE_QUERY,
  POINTER_FINE_QUERY,
  WIDE_QUERY,
  pointerFor,
  widthClassFor,
  type PointerKind,
  type WidthClass,
} from "#core/shared/layout/width-class";

const widthClass: Ref<WidthClass> = shallowRef("wide");
const pointer: Ref<PointerKind> = shallowRef("fine");

let attached = false;
function attach() {
  if (attached || !import.meta.client || typeof window.matchMedia !== "function") return;
  attached = true;

  const compact = window.matchMedia(COMPACT_QUERY);
  const wide = window.matchMedia(WIDE_QUERY);
  const syncWidth = () => (widthClass.value = widthClassFor(compact.matches, wide.matches));
  syncWidth();
  compact.addEventListener("change", syncWidth);
  wide.addEventListener("change", syncWidth);

  const fine = window.matchMedia(POINTER_FINE_QUERY);
  const coarse = window.matchMedia(POINTER_COARSE_QUERY);
  const syncPointer = () => (pointer.value = pointerFor(fine.matches, coarse.matches));
  syncPointer();
  fine.addEventListener("change", syncPointer);
  coarse.addEventListener("change", syncPointer);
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
    /** Primary pointer: fine (mouse, trackpad) · coarse (touch) · none. SSR says `fine`. */
    pointer,
    isCompact: computed(() => widthClass.value === "compact"),
  };
}
