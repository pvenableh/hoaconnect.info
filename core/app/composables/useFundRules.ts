import type { FloridaLaw } from "#core/shared/funds/florida";

export interface FundRulesAnswer {
  on: boolean;
  law: FloridaLaw | null;
  funds: Array<{ id: string; name: string; kind: string; status?: string | null; purpose?: string | null; sirs?: boolean | null; shares_operating_account?: boolean | null; close_out?: unknown }>;
}

/** The community's fund rules (GET /api/org/funds/rules). Empty until loaded, or when the read is refused. */
export function useFundRules(orgId: () => string | null | undefined) {
  const none = (): FundRulesAnswer => ({ on: false, law: null, funds: [] });
  const rules = ref<FundRulesAnswer>(none());
  async function load() {
    const id = orgId();
    if (!id) return;
    try {
      rules.value = await $fetch<FundRulesAnswer>("/api/org/funds/rules", { query: { orgId: id } });
    } catch {
      rules.value = none();
    }
  }
  onMounted(load);
  watch(orgId, load);
  return { rules, reload: load };
}
