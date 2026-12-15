<!--
  VendorsMergeSheet — Merge Vendors (docs/plan-finance-dashboard.md §4a), the
  admin's. Pick the vendor to keep and the one to merge into it: the other's
  expenses, bank rows and names move across, its name becomes an other name,
  and it is archived, not deleted. One Community Ledger line.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { vendorLabel } from "#core/shared/finance/vendors";

const props = defineProps<{ open: boolean; orgId: string; vendors: Array<{ id?: string; company?: string | null; name?: string | null; status?: string | null }> }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const keep = ref("");
const drop = ref("");
const saving = useSaving();
watch(
  () => props.open,
  (o) => {
    if (o) keep.value = drop.value = "";
  },
);
const options = computed(() =>
  props.vendors
    .filter((v) => v.id && v.status !== "archived")
    .map((v) => ({ value: v.id!, label: vendorLabel(v) }))
    .sort((a, b) => a.label.localeCompare(b.label)),
);
const keepOptions = computed(() => options.value.filter((o) => o.value !== drop.value));
const dropOptions = computed(() => options.value.filter((o) => o.value !== keep.value));
const labelOf = (id: string) => options.value.find((o) => o.value === id)?.label ?? "";
const ready = computed(() => !!keep.value && !!drop.value && keep.value !== drop.value);

async function merge() {
  if (!ready.value) return;
  await saving.run(async () => {
    try {
      const r = await $fetch<{ moved: Record<string, number> }>("/api/org/vendors/merge", {
        method: "POST",
        body: { orgId: props.orgId, keep: keep.value, drop: drop.value },
      });
      const n = (r.moved?.expenses ?? 0) + (r.moved?.bank_rows ?? 0);
      toast.success(`${labelOf(drop.value)} merged into ${labelOf(keep.value)}${n ? `: ${n} ${n === 1 ? "record" : "records"} moved` : ""}`);
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't merge those vendors. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Merge Vendors" description="Two entries for one vendor become one. Nothing is deleted." size="sm">
    <form id="vendor-merge-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="merge">
      <div class="grid gap-1.5">
        <Label for="merge-keep">Keep this vendor</Label>
        <AppCombobox id="merge-keep" v-model="keep" :options="keepOptions" placeholder="Choose the vendor to keep" empty-text="No vendor matches." />
      </div>
      <div class="grid gap-1.5">
        <Label for="merge-drop">Merge this one into it</Label>
        <AppCombobox id="merge-drop" v-model="drop" :options="dropOptions" placeholder="Choose the duplicate" empty-text="No vendor matches." />
      </div>
      <p v-if="ready" class="type-meta t-text-muted" data-testid="merge-explain">
        {{ labelOf(drop) }}'s expenses, bank rows and names move to {{ labelOf(keep) }}. {{ labelOf(drop) }} becomes another name for {{ labelOf(keep) }} and is archived. This is written to the Community Ledger.
      </p>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="vendor-merge-form" :saving="saving.is()" saving-label="Merging…" :disabled="!ready">Merge Vendors</AppButton>
    </template>
  </AppBottomSheet>
</template>
