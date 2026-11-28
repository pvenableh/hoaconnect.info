/**
 * Consume the installed app's launch param (`?source=pwa` / `?source=shortcut`,
 * see `#core/shared/pwa/launch`) once the first page has hydrated: note where
 * the launch came from on `<html data-launch>`, then drop the param with a
 * `router.replace` so it never sits in history. A replace sent while Nuxt is
 * still hydrating is dropped (checked in the pane: the URL kept its param), so
 * this waits on the hydration hook, as `useWidthClass` does, and not on
 * `requestAnimationFrame`, which stalls in a background tab or hidden pane.
 */
import { consumeLaunchParam } from "#core/shared/pwa/launch";

export default defineNuxtPlugin((nuxtApp) => {
  if (!import.meta.client) return;
  const router = useRouter();
  const consume = () => {
    const route = router.currentRoute.value;
    const { source, query } = consumeLaunchParam(route.query);
    if (!source) return;
    document.documentElement.dataset.launch = source;
    void router.replace({ path: route.path, query: query as typeof route.query, hash: route.hash });
  };
  if (nuxtApp.isHydrating) nuxtApp.hooks.hookOnce("app:suspense:resolve", () => void setTimeout(consume, 0));
  else void router.isReady().then(consume);
});
