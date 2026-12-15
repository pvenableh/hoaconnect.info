<!--
  PropertyManagementRoutingSheet — which management vendor hears about each
  kind of inquiry, edited in a sheet on a phone (docs/plan-ux-rollout.md
  W11.5, 2.9 "Settings"). It edits a copy: Cancel changes nothing, Save hands
  the map to the page, which writes it. The desk keeps its inline selects.
-->
<script setup lang="ts">
const props = defineProps<{
  map: Record<string, string>;
  types: readonly { type: string; label: string }[];
  options: readonly { value: string; label: string }[];
  /** Writes the map; false when refused, and the sheet stays. */
  save: (map: Record<string, string>) => Promise<boolean>;
}>();
const open = defineModel<boolean>("open", { default: false });

const draft = ref<Record<string, string>>({});
watch(open, (o) => {
  if (o) draft.value = { ...props.map };
}, { immediate: true });

const saving = useSaving();
const submit = () =>
  saving.run(async () => {
    if (await props.save({ ...draft.value })) open.value = false;
  });
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Inquiry routing" description="Which management vendor is notified for each kind of inquiry." :detents="['large']">
    <form id="inquiry-routing-form" :ref="saving.root" class="space-y-3 py-2" data-testid="routing-sheet" @submit.prevent="submit">
      <div v-for="t in types" :key="t.type" class="flex flex-col gap-1.5">
        <Label :for="`routing-${t.type}`" class="type-label t-text-muted">{{ t.label }}</Label>
        <select :id="`routing-${t.type}`" v-model="draft[t.type]" class="flex h-11 w-full rounded-md border bg-transparent px-3 text-sm" :data-routing="t.type">
          <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
      <p class="text-xs t-text-muted">Routes to active vendors in the Management category whose role matches.</p>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
      <AppButton type="submit" form="inquiry-routing-form" :saving="saving.is()" data-testid="routing-save">Save routing</AppButton>
    </template>
  </AppBottomSheet>
</template>
