<!--
  VendorsTidy — Vendors to tidy (docs/plan-finance-dashboard.md §4a): each
  distinct vendor name typed on an expense before the directory, with its
  count and total, and a picker to give it a directory vendor or add one. The
  typed text stays on the expenses as what was typed. Hidden when none is left.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { PickedVendor } from "./Picker.vue";

const props = defineProps<{ orgId: string; version?: number }>();
const emit = defineEmits<{ changed: [] }>();

interface Group { name: string; key: string; count: number; total: number }
const { data, refresh } = await useAsyncData<Group[]>(
  () => `vendor-tidy-${props.orgId}`,
  async () => (await $fetch<{ groups: Group[] }>("/api/org/vendors/tidy", { query: { orgId: props.orgId } }).catch(() => ({ groups: [] as Group[] }))).groups,
  { server: false, watch: [() => props.orgId, () => props.version], default: () => [] as Group[] },
);
const groups = computed(() => data.value ?? []);

const money = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
const choosing = ref<string | null>(null);
const saving = useSaving({ rows: true });

async function assign(g: Group, v: PickedVendor | null) {
  if (!v) return;
  await saving.run(g.key, async () => {
    try {
      const r = await $fetch<{ assigned: number }>("/api/org/vendors/tidy", { method: "POST", body: { orgId: props.orgId, name: g.name, vendor: v.id } });
      toast.success(`${r.assigned} ${r.assigned === 1 ? "expense" : "expenses"} now with ${v.label}`);
      choosing.value = null;
      await refresh();
      emit("changed");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't assign that vendor. Try again."));
    }
  });
}
</script>

<template>
  <section v-if="groups.length" class="space-y-2" aria-labelledby="vendors-tidy-title" data-testid="vendors-tidy">
    <div>
      <h2 id="vendors-tidy-title" class="type-card t-text">Vendors to tidy</h2>
      <p class="type-meta t-text-muted">Names typed on expenses before the directory. Give each one a vendor, or add it.</p>
    </div>
    <AppGroupedList as="ul">
      <li v-for="g in groups" :key="g.key" class="px-4 py-3 space-y-2" :data-tidy="g.key">
        <div class="flex items-baseline justify-between gap-3">
          <span class="t-text break-words">{{ g.name }}</span>
          <span class="type-meta t-text-muted tabular-nums shrink-0">{{ g.count }} · {{ money(g.total) }}</span>
        </div>
        <VendorsPicker v-if="choosing === g.key" :org-id="orgId" :model-value="null" :seed="g.name" @picked="(v) => assign(g, v)" />
        <AppButton v-else type="button" variant="outline" size="sm" :disabled="saving.is(g.key)" @click="choosing = g.key">Assign or Add</AppButton>
      </li>
    </AppGroupedList>
  </section>
</template>
