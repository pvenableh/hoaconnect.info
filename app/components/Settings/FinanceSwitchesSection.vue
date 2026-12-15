<!--
  Setup › Payments, "Finances" (docs/plan-finance-dashboard.md §4). Admin only:
  the read answers admins alone, so the section stays hidden until it does.
  Two switches, written by one route that also writes the Community Ledger.
-->
<template>
  <section v-if="switches" class="space-y-2" aria-labelledby="payment-settings-finances" data-testid="finance-switches">
    <h2 id="payment-settings-finances" class="type-meta px-4">Finances</h2>
    <AppGroupedList as="ul">
      <li>
        <AppGroupedRow icon="lucide:chart-column" title="Owners can see Finances">
          <template #trailing>
            <AppSwitch
              :model-value="saving.choice('owners_see_finances', switches.owners_see_finances)"
              :disabled="saving.active.value"
              aria-label="Owners can see Finances"
              data-testid="owners-see-finances-switch"
              @update:model-value="(v: boolean) => set('owners_see_finances', v)"
            />
          </template>
        </AppGroupedRow>
      </li>
      <li>
        <AppGroupedRow icon="lucide:store" title="Show vendors on Finances">
          <template #trailing>
            <AppSwitch
              :model-value="saving.choice('owners_see_vendors', switches.owners_see_vendors)"
              :disabled="saving.active.value || !switches.owners_see_finances"
              aria-label="Show vendors on Finances"
              data-testid="owners-see-vendors-switch"
              @update:model-value="(v: boolean) => set('owners_see_vendors', v)"
            />
          </template>
        </AppGroupedRow>
      </li>
    </AppGroupedList>
    <p class="type-meta px-4">Finances shows owners where the money went, by category and month. Vendors adds the by-vendor view, each vendor's name on an expense, and a page for each vendor with what it was paid every year. The Community Ledger always names the vendor paid.</p>
  </section>
</template>

<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string }>();
type Switches = { owners_see_finances: boolean; owners_see_vendors: boolean };

const saving = useSaving();
const { patchActiveHoa } = useActiveHoa();
// A non-admin gets 403 and `data` stays null: the section is not shown.
const { data: switches } = useFetch<Switches | null>("/api/org/money/finance-switches", {
  query: computed(() => ({ orgId: props.orgId })),
  server: false,
  default: () => null,
});

async function set(field: keyof Switches, value: boolean) {
  await saving.run(
    field,
    async () => {
      try {
        const saved = await $fetch<Switches>("/api/org/money/finance-switches", { method: "PATCH", body: { orgId: props.orgId, [field]: value } });
        switches.value = saved;
        // The owners' nav row reads the switch from the cached community.
        if (field === "owners_see_finances") patchActiveHoa({ owners_see_finances: value } as never);
        toast.success(field === "owners_see_finances" ? (value ? "Owners can see Finances" : "Finances is hidden from owners") : value ? "Finances shows vendors" : "Vendors are hidden on Finances");
      } catch (e) {
        toast.error(failureReason(e, "Couldn't change that. Try again."));
      }
    },
    { choice: value }
  );
}
</script>
