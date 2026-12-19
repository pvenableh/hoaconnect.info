// inbox-redirect.global.ts — `/[slug]/admin/channels` with no channel opens the
// inbox (docs/plan-inbox-and-presence.md §2.3). `/admin/channels/[channel]`
// stays: the board room and direct messages open there.
//
// Global, and named to run before module.global (alphabetical order), so an old
// Messages link reaches the inbox for every role, whatever the channels module
// and the room's own gate (channel-access) would say about the bare list.
export default defineNuxtRouteMiddleware((to) => {
  const slug = to.params.slug as string | undefined;
  if (!slug) return;
  const rel = to.path.replace(new RegExp(`^/${slug}`), "").replace(/\/+$/, "");
  if (rel !== "/admin/channels") return;
  return navigateTo({ path: `/${slug}/inbox`, query: to.query }, { replace: true });
});
