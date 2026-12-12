import { useMediaQuery } from "@vueuse/core";

/**
 * True on a phone (below 768 px) — but only once the page has mounted.
 *
 * WHY: a page that swaps its whole layout on `useMediaQuery` renders the desk
 * on the server (it has no width) and the phone on the client, and hydration
 * fails (`check:phone` counts the mismatch). Reading the query after mount
 * lets the server's HTML hydrate unchanged; the phone layout follows a tick
 * later. For a small piece that renders the same either way (a bar shown only
 * while selecting), `useMediaQuery` alone is fine.
 */
export function usePhoneLayout() {
  const query = useMediaQuery("(max-width: 767.98px)");
  const mounted = ref(false);
  onMounted(() => (mounted.value = true));
  return computed(() => mounted.value && query.value);
}
