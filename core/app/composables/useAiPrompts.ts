/**
 * useAiPrompts — the suggested prompts and what picking one does
 * (docs/plan-ai-access.md §3.5). Community prompts come from
 * GET /api/ai/prompts; prompts about the record on screen are built here from
 * the record the page already holds, so they cost no request.
 *
 * With AI on a prompt goes to the model that can answer it; otherwise it runs
 * its resolver: a page, or guided search (Spotlight unless the caller has its
 * own box). A `fact` is shown by the caller.
 */
import {
  promptsFor,
  resolvePrompt,
  type AiPrompt,
  type PromptEntity,
  type PromptModel,
} from "#core/shared/ai/prompts";
import { orgWithLockedKeys } from "#core/shared/features/feature-state";
import { useRoleContext } from "./useRoleContext";

export interface RunPromptOptions {
  /** The model surface the caller may use here; null when its AI is off. */
  model: PromptModel | null;
  ask?: (text: string) => void;
  /** The caller's own search box; Spotlight without one. */
  search?: (q: string) => void;
  /** Runs before leaving the surface (a panel closing itself). */
  leave?: () => void;
}

export function useAiPrompts() {
  const orgId = useState<string | null>("selectedOrgId", () => null);
  const { context, actors, capabilities, load: loadRole } = useRoleContext();
  const { activeHoa } = useActiveHoa();
  const { buildOrgPath } = useOrgNavigation();
  const router = useRouter();
  const spotlight = useSpotlight();

  const prompts = ref<AiPrompt[]>([]);
  let seq = 0;

  /** The community's prompts for this person; empty when there is nothing to offer. */
  async function load(scope?: string | null): Promise<void> {
    const mine = ++seq;
    const id = orgId.value;
    if (!id) {
      prompts.value = [];
      return;
    }
    try {
      const res = await $fetch<{ prompts: AiPrompt[] }>("/api/ai/prompts", { query: { orgId: id, ...(scope ? { scope } : {}) } });
      if (mine === seq) prompts.value = res?.prompts ?? [];
    } catch {
      if (mine === seq) prompts.value = [];
    }
  }

  /** Prompts about the record on screen. Reads nothing. */
  function forEntity(entity: PromptEntity | null | undefined): AiPrompt[] {
    const c = context.value;
    if (!entity?.type || !c) return [];
    return promptsFor(
      { active: c.active, residency: c.residency, hats: c.hats, areas: c.areas, actors: actors.value },
      capabilities.value,
      { org: orgWithLockedKeys(activeHoa.value as any) },
      null,
      entity,
    );
  }

  /** Do what picking `prompt` does; returns the fact to show when that is the answer. */
  function run(prompt: AiPrompt, opts: RunPromptOptions): string | null {
    const action = resolvePrompt(prompt, opts.ask ? opts.model : null);
    if ("fact" in action) return action.fact;
    if ("ask" in action) {
      opts.ask!(action.ask);
    } else if ("to" in action) {
      opts.leave?.();
      router.push(buildOrgPath(action.to));
    } else if (opts.search) {
      opts.search(action.search);
    } else {
      opts.leave?.();
      spotlight.openWith(action.search);
    }
    return null;
  }

  return { prompts, load, forEntity, run, loadRole };
}
