<!--
  FundSelect — which fund a charge, schedule or expense lands in
  (docs/spec-funds.md §4). Reads the community's funds from GET /api/org/funds
  (a name list for a manager, the books for an admin or a board seat) and offers
  the open ones. Empty means Operating, as everywhere else. A native select, as
  the surrounding forms use; app/components/ui is untouched.
-->
<script setup lang="ts">
const props = defineProps<{ orgId: string | null; disabled?: boolean }>();
const model = defineModel<string>({ default: "" });

const { data } = await useFetch<{ funds: Array<{ id: string; name: string; kind: string; status: string }> }>("/api/org/funds", {
  query: computed(() => ({ orgId: props.orgId })),
  immediate: !!props.orgId,
  watch: [() => props.orgId],
  default: () => ({ funds: [] }),
});

const open = computed(() => (data.value?.funds ?? []).filter((f) => f.status !== "closed"));
const operating = computed(() => open.value.find((f) => f.kind === "operating"));
</script>

<template>
  <select v-model="model" :disabled="disabled" class="w-full px-3 py-2 border rounded-md bg-background">
    <option value="">{{ operating?.name ?? "Operating" }}</option>
    <option v-for="f in open.filter((x) => x.kind !== 'operating')" :key="f.id" :value="f.id">{{ f.name }}</option>
  </select>
</template>
