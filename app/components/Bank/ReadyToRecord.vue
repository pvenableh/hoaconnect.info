<!--
  ReadyToRecord — the phone's slot on Bank (docs/spec-payments-desk.md §9,
  D-31): money in with a confirmed home, not yet matched, each with Record as
  Payment. Choosing homes and matching stay at the desk. Rows before the
  books' start are not here (there is nothing to record on them); a line says
  how many were left out.
-->
<script setup lang="ts">
import { fdate, money, type BankRow } from "./bank";

const props = defineProps<{ orgId: string; version: number; canAct: boolean }>();
const emit = defineEmits<{ record: [row: BankRow] }>();

const { data, status } = useAsyncData<{ rows: BankRow[]; beforeStart: number }>(
  () => `bank-ready-${props.orgId}`,
  async () => {
    const res = await $fetch<{ transactions: BankRow[] }>("/api/org/bank/transactions", {
      query: { orgId: props.orgId, match_kind: "none", pending: "false", limit: 200 },
    });
    const ready = res.transactions.filter((r) => !r.removed_at && (r.amount ?? 0) > 0 && r.party?.kind === "unit");
    const rows = ready.filter((r) => !r.beforeStart);
    return { rows, beforeStart: ready.length - rows.length };
  },
  { server: false, watch: [() => props.orgId, () => props.version], default: () => ({ rows: [], beforeStart: 0 }) },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
</script>

<template>
  <div class="space-y-2" data-testid="bank-ready-to-record">
    <h3 class="text-sm font-medium t-text">Ready to Record</h3>
    <div v-if="pending" class="py-6 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading rows to record" /></div>
    <p v-else-if="!data?.rows.length" class="text-sm t-text-muted">Nothing to record. Bank rows with a confirmed home show here.</p>
    <AppGroupedList v-else as="ul" aria-label="Ready to Record">
      <li v-for="r in data.rows" :key="r.id" class="flex items-center gap-3 px-4 py-3" :data-row="r.id">
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium t-text">{{ r.party?.label }}</p>
          <p class="text-xs t-text-muted tabular-nums">{{ money(r.amount ?? 0) }} · {{ fdate(r.date) }}</p>
        </div>
        <AppButton v-if="canAct" size="sm" variant="outline" @click="emit('record', r)">Record as Payment</AppButton>
      </li>
    </AppGroupedList>
    <p v-if="!pending && data?.beforeStart" class="text-xs t-text-muted" data-testid="bank-ready-before-start">
      Before your start date: {{ data.beforeStart }} {{ data.beforeStart === 1 ? "row" : "rows" }}, not recorded here.
    </p>
  </div>
</template>
