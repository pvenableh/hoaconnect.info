/**
 * useGuides — what How This Works and the hints are picked by, and which hints
 * a person has turned off (docs/spec-guides.md §3). The community's facts come
 * from one read per community; the role is the one the layout already holds.
 */
import { guideContext, audienceFrom, hintFits } from "#core/shared/guides/select";
import { HINTS_AT_ONCE, hintById } from "#core/shared/guides/hints";
import type { GuideContext, GuideOrgContext, GuideScreen } from "#core/shared/guides/types";

const inflight = new Set<string>();

export function useGuides() {
  const orgId = useState<string | null>("selectedOrgId", () => null);
  const byOrg = useState<Record<string, GuideOrgContext>>("guideOrgContext", () => ({}));
  const off = useState<string[] | null>("guideHintsOff", () => null);
  const { context } = useRoleContext();
  const { capabilities } = useCapabilities();

  async function load() {
    const id = orgId.value;
    if (id && !byOrg.value[id] && !inflight.has(id)) {
      inflight.add(id);
      try {
        const res = await $fetch<GuideOrgContext>("/api/org/guides/context", { query: { orgId: id } });
        byOrg.value = { ...byOrg.value, [id]: res };
      } catch {
        // No help is better than wrong help; the next screen asks again.
      } finally {
        inflight.delete(id);
      }
    }
    // With the flag off (G6) nothing is drawn, so the person's dismissals are not read either.
    if (id && byOrg.value[id]?.on && off.value === null && !inflight.has("prefs")) {
      inflight.add("prefs");
      try {
        const res = await $fetch<{ prefs?: { guides?: { off?: string[] } } }>("/api/user/app-prefs");
        off.value = res.prefs?.guides?.off ?? [];
      } catch {
        off.value = [];
      } finally {
        inflight.delete("prefs");
      }
    }
  }

  const org = computed(() => (orgId.value ? byOrg.value[orgId.value] : undefined));
  const contextFor = (screen: GuideScreen): GuideContext | null =>
    org.value?.on ? guideContext(screen, org.value, audienceFrom(context.value, capabilities.value)) : null;

  async function save(patch: { off?: string[]; reset?: true }) {
    try {
      await $fetch("/api/user/app-prefs", { method: "PATCH", body: { guides: patch } });
    } catch {
      // The demo and an offline phone keep the choice on this screen only.
    }
  }
  const dismiss = (id: string) => {
    off.value = [...new Set([...(off.value ?? []), id])];
    return save({ off: [id] });
  };
  const showAgain = () => {
    off.value = [];
    return save({ reset: true });
  };

  return { orgId, off, load, contextFor, dismiss, showAgain };
}

/** At most two hints on a page: the first two that mounted get in. */
export function useGuideHint(id: string) {
  const guides = useGuides();
  const queue = useState<string[]>("guideHintQueue", () => []);
  const key = `${id}#${useId()}`;
  const hint = hintById(id);

  const eligible = computed(() => {
    const ctx = guides.contextFor("payments");
    return !!hint && !!ctx && guides.off.value !== null && !guides.off.value.includes(id) && hintFits(hint, ctx);
  });
  watch(
    eligible,
    (now) => {
      const without = queue.value.filter((k) => k !== key);
      queue.value = now ? [...without, key] : without;
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    queue.value = queue.value.filter((k) => k !== key);
  });
  onMounted(() => void guides.load());

  const shown = computed(() => {
    const at = queue.value.indexOf(key);
    return eligible.value && at >= 0 && at < HINTS_AT_ONCE;
  });
  return { hint, shown, gotIt: () => guides.dismiss(id) };
}
