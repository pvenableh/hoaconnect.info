// useReceivablesPeople — the households and units a recorder can pick from
// (docs/spec-receivables.md §6), from GET /api/org/receivables/people: a
// manager with `billing` may hold no directory read, so the list comes through
// the receivables gate rather than the Directus collections. Cached per org.

export interface PersonOption {
  value: string;
  label: string;
}

interface PeopleResponse {
  households: Array<{ id: string; name: string }>;
  units: Array<{ id: string; unitNumber: string | null }>;
}

const EMPTY = { households: [] as PersonOption[], units: [] as PersonOption[] };

export function useReceivablesPeople(orgId: Ref<string | null | undefined>) {
  const { data, status } = useAsyncData(
    () => `receivables-people-${orgId.value}`,
    async () => {
      const org = orgId.value;
      if (!org) return EMPTY;
      try {
        const res = await $fetch<PeopleResponse>("/api/org/receivables/people", { query: { orgId: org } });
        return {
          households: res.households.map((h) => ({ value: h.id, label: h.name })),
          units: res.units.map((u) => ({ value: u.id, label: u.unitNumber ? `Unit ${u.unitNumber}` : "Unit" })),
        };
      } catch {
        return EMPTY;
      }
    },
    { server: false, watch: [orgId], default: () => EMPTY },
  );

  return {
    households: computed(() => data.value?.households ?? []),
    units: computed(() => data.value?.units ?? []),
    pending: computed(() => status.value === "idle" || status.value === "pending"),
  };
}
