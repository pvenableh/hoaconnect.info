/**
 * useWaitingScope — what the person is looking at, as a scope for counting and
 * ordering what waits (core/shared/ai/waiting.ts): the record the page has told
 * the assistant about, else the area of the app the route is in.
 *
 * The Summon mark counts with it and the panel's "Waiting for you" list puts
 * this page's cards first with it, so the two always describe the same set.
 */
import { parseWaitingScope, type WaitingScope, type WaitingScopeInput } from "#core/shared/ai/waiting";

export const useWaitingScope = () => {
  const route = useRoute();
  const { currentContext } = useAiContext();

  /** The route inside the community: `/{slug}/admin/requests` is `/admin/requests`. */
  const relativePath = computed(() => {
    const slug = route.params.slug;
    const path = route.path;
    if (typeof slug !== "string" || !slug) return path;
    return path.startsWith(`/${slug}`) ? path.slice(slug.length + 1) || "/" : path;
  });

  /** What to send the server: a record when there is one, the route otherwise. */
  const query = computed<WaitingScopeInput>(() => {
    const { entityType, entityId } = currentContext.value;
    if (entityType && entityId && parseWaitingScope({ entityType, entityId })) {
      return { entityType, entityId: String(entityId) };
    }
    return { route: relativePath.value };
  });

  const scope = computed<WaitingScope>(() => parseWaitingScope(query.value) ?? { kind: "all" });

  return { scope, query, relativePath };
};
