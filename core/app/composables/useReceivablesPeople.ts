// useReceivablesPeople — the households and units a recorder can pick from
// (docs/spec-receivables.md §6). Admins and board seats read them from the
// directory collections; a manager with `billing` may not hold that read, so
// the answer falls back to the households that owe something (the aging
// route's rows), which is who a cheque most often comes from. Cached per org.
import type { HoaMember, HoaUnit } from "../../types/directus";

export interface PersonOption {
  value: string;
  label: string;
}

export function useReceivablesPeople(orgId: Ref<string | null | undefined>) {
  const { list: listMembers } = useDirectusItems<HoaMember>("hoa_members");
  const { list: listUnits } = useDirectusItems<HoaUnit>("hoa_units");

  const { data, status } = useAsyncData(
    () => `receivables-people-${orgId.value}`,
    async () => {
      const org = orgId.value;
      const empty = { households: [] as PersonOption[], units: [] as PersonOption[], limited: false };
      if (!org) return empty;
      try {
        const [members, units] = await Promise.all([
          listMembers({
            fields: ["id", "first_name", "last_name"],
            filter: { organization: { _eq: org }, status: { _neq: "archived" } },
            sort: ["first_name", "last_name"],
            limit: 500,
          }),
          listUnits({ fields: ["id", "unit_number"], filter: { organization: { _eq: org } }, sort: ["unit_number"], limit: 500 }),
        ]);
        const households = ((members || []) as HoaMember[]).map((m) => ({
          value: String(m.id),
          label: [m.first_name, m.last_name].filter(Boolean).join(" ") || "Member",
        }));
        if (households.length) {
          return {
            households,
            units: ((units || []) as HoaUnit[]).map((u) => ({ value: String(u.id), label: `Unit ${u.unit_number}` })),
            limited: false,
          };
        }
      } catch {
        // No directory read: fall through to who owes.
      }
      try {
        const aging = await $fetch<{ funds: Array<{ report: { rows: Array<{ memberId: string; memberName: string }> } }> }>("/api/org/receivables/aging", {
          query: { orgId: org, by: "member" },
        });
        const seen = new Map<string, string>();
        for (const f of aging.funds) for (const r of f.report.rows) if (r.memberId !== "none") seen.set(r.memberId, r.memberName);
        return { households: [...seen].map(([value, label]) => ({ value, label })), units: [] as PersonOption[], limited: true };
      } catch {
        return { ...empty, limited: true };
      }
    },
    { server: false, watch: [orgId], default: () => ({ households: [] as PersonOption[], units: [] as PersonOption[], limited: false }) },
  );

  return {
    households: computed(() => data.value?.households ?? []),
    units: computed(() => data.value?.units ?? []),
    /** True when only the households that owe could be listed. */
    limited: computed(() => data.value?.limited === true),
    pending: computed(() => status.value === "idle" || status.value === "pending"),
  };
}
