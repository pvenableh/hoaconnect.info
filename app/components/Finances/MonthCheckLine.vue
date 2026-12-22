<!--
  MonthCheckLine — the one line at the top of Finances: "November agrees with the bank" or "November: 3 things
  to look at" (docs/spec-month-close.md §4; package C.4). Tap it for the sheet. Plain words: no journal, no
  reconciliation workspace. Shows nothing for owners, or for a community that keeps no ledger here.
-->
<script setup lang="ts">
import MonthCheckSheet from "./MonthCheckSheet.vue";
import type { MonthLine } from "#core/shared/ledger/close/month-line";

const props = defineProps<{ orgId: string }>();
const sheet = ref(false);
const { data, refresh } = await useAsyncData(
  () => `month-line-${props.orgId}`,
  () => ($fetch<{ line: MonthLine; canCheck: boolean; canSignOff: boolean; state: string }>("/api/org/ledger/month/line", { query: { orgId: props.orgId } }) as Promise<any>).catch(() => null),
  { server: false, watch: [() => props.orgId] },
);
const icon = computed(() => ({ agree: "lucide:circle-check", look: "lucide:circle-alert", checked: "lucide:clock", signed: "lucide:lock", behind: "lucide:calendar-clock" })[data.value?.line.tone ?? "agree"]);
</script>

<template>
  <div v-if="data?.line">
    <!-- allow-raw-button: the whole card is the control, like a list row -->
    <button type="button" class="ios-card w-full p-3 flex items-center gap-3 text-left" data-testid="month-line" :data-tone="data.line.tone" @click="sheet = true">
      <Icon :name="icon" class="w-5 h-5 shrink-0" :class="data.line.tone === 'look' ? 'text-amber-600 dark:text-amber-400' : 't-text-muted'" aria-hidden="true" />
      <span class="flex-1 type-body">{{ data.line.text }}</span>
      <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
    </button>
    <MonthCheckSheet v-model:open="sheet" :org-id="orgId" :period="data.line.period" :can-check="data.canCheck" :can-sign-off="data.canSignOff" @changed="refresh()" />
  </div>
</template>
