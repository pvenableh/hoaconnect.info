/**
 * useAttention — may this person see "Worth a look" notices here?
 * (docs/plan-ai-access.md §2.12). They are arithmetic over the community's own
 * rows, so they sit outside the AI: the community's `attention` switch and the
 * notices route's role check (admins and seated board members). Proposing from
 * one is the AI's (`useAiAccess().can("notices")`).
 */
import { useRoleContext } from "./useRoleContext";

export const useAttention = () => {
  const { isEnabled } = useModules();
  const { context, ready, load } = useRoleContext();
  const sees = (): boolean =>
    ready.value && !!(context.value?.hats.admin || context.value?.hats.board) && isEnabled("attention");
  return { sees, load: () => load() };
};
