/**
 * useAiAccess — which AI surfaces the signed-in person may use here
 * (docs/plan-ai-access.md §3). Reads the `ai` map of the role context, which the
 * server computes with the same function its AI routes enforce, so it adds no
 * request of its own.
 *
 * The map only narrows: a caller keeps its own role checks, because a surface
 * being on does not open every route under it (the notices list is admin and
 * board, proposing is admin only).
 *
 * Off until the map has loaded, so a control never flashes and no AI request
 * leaves for someone who may not make it. Code that fetches waits on `load()`
 * first, then asks `can()`.
 */
import { getCurrentInstance, onMounted } from "vue";
import { AI_SURFACE_FEATURE, type AiSurface } from "#core/shared/ai/access";
import { useRoleContext } from "./useRoleContext";

export const useAiAccess = () => {
  const { isEnabled } = useModules();
  const { ai, ready, load } = useRoleContext();

  // The community's switch too: it follows a change in Settings before the map is read again.
  const can = (surface: AiSurface): boolean =>
    ready.value && ai.value?.[surface] === true && isEnabled(AI_SURFACE_FEATURE[surface]);

  if (import.meta.client) {
    if (getCurrentInstance()) onMounted(() => void load());
    else void load();
  }

  return { can, ready, load: () => load(), reload: () => load(true) };
};
