<!--
  FundPicker — which fund a QuickBooks class or item lands in
  (docs/spec-quickbooks.md §6). The funds come with the mapping answer, so it
  reads nothing itself. Empty means Operating, as everywhere else. A native
  select, as FundSelect is; app/components/ui is untouched.
-->
<script setup lang="ts">
defineProps<{ funds: Array<{ id: string; name: string; kind: string }>; disabled?: boolean; label: string }>();
const model = defineModel<string>({ default: "" });
</script>

<template>
  <select v-model="model" :disabled="disabled" :aria-label="label" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
    <option value="">{{ funds.find((f) => f.kind === "operating")?.name ?? "Operating" }}</option>
    <option v-for="f in funds.filter((x) => x.kind !== 'operating')" :key="f.id" :value="f.id">{{ f.name }}</option>
  </select>
</template>
