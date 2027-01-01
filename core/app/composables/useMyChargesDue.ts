// useMyChargesDue — the Pay badge: how many of my charges are due now in the
// community on screen (dueNowCount, the split Home's "owed" and Pay use).
//
// The badge used to count unread `payment` notifications, so a notice about
// next month's dues lit it while nothing was owed, and paying left it up until
// the notice was read. It now answers "do I owe something today?" and clears
// when I pay.
//
// One shared read (useState): the member's open charges, a handful of rows.
// It reads when the dock mounts or the membership changes, and again on leaving
// Pay (where a payment happens). Each route change recounts against today, so a
// charge whose due day arrives while the app is open counts without a re-read.
// Best-effort: a failed read keeps the last rows.
import { dueNowCount, type ChargeRow } from "#core/shared/home/glances";

export function useMyChargesDue() {
  const rows = useState<ChargeRow[]>("my-charges-due-rows", () => []);
  const rowsFor = useState<string | null>("my-charges-due-org", () => null);
  const now = useState<number>("my-charges-due-now", () => Date.now());
  const { currentDomainOrgId, currentDomainMembership } = useCurrentDomainAccess();
  const memberId = computed(() => (currentDomainMembership.value?.id as string | undefined) ?? null);

  async function refresh() {
    const organization = currentDomainOrgId.value;
    if (!organization || !memberId.value) {
      rowsFor.value = null;
      rows.value = [];
      return;
    }
    if (rowsFor.value !== organization) {
      rowsFor.value = organization;
      rows.value = [];
    }
    try {
      // The server read says which charges count (`counted`, spec-quickbooks Decided 12).
      const res = await $fetch<{ charges: ChargeRow[] }>("/api/org/money/my-charges", { query: { orgId: organization } });
      // Another community is on screen now: these are not its charges.
      if (rowsFor.value !== organization) return;
      rows.value = (res.charges ?? []).filter((c) => ["active", "partially_paid", "overdue"].includes(String(c.status)) && Number(c.amount_remaining) > 0);
    } catch {
      /* keep the last rows */
    }
  }

  const count = computed(() => dueNowCount(rows.value, now.value));

  /** Read while mounted, only while `enabled` (a dock that shows Pay) is true. */
  function watchLive(enabled: Ref<boolean> | ComputedRef<boolean>) {
    const route = useRoute();
    const sync = () => (enabled.value ? refresh() : (rows.value = []));
    onMounted(() => {
      void sync();
      watch([enabled, memberId], () => void sync());
      watch(
        () => route.path,
        (to, from) => {
          now.value = Date.now();
          if (enabled.value && /\/payments(\/|$)/.test(from ?? "") && !/\/payments(\/|$)/.test(to)) void refresh();
        },
      );
    });
  }

  return { count, refresh, watchLive };
}
