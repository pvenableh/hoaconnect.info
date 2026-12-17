<!--
  PdfBatch — many monthly PDF statements of one account (PB.10,
  docs/spec-past-books.md §15): how many reads and about what they cost, then
  each month as imported, already here, needs fixing (PB.8's fix screen) or
  not read, and any month the balances say is missing. Lives inside the upload
  sheet (no card of its own); the sheet holds the batch.
-->
<script setup lang="ts">
import { PDF_READ_CREDITS, type BalanceGap, type BatchStatus } from "#core/shared/bank/statement-batch";
import { fdate, money } from "~/components/Bank/bank";
import type { PdfBatchItem } from "./pdf-batch";

const props = defineProps<{
  items: PdfBatchItem[];
  gaps: BalanceGap[];
  unread: number;
  left: number;
  running: boolean;
  stopping: boolean;
  /** Why the run stopped early, in words. */
  stopped: string;
  started: boolean;
  spent: number;
}>();
const emit = defineEmits<{ run: []; stop: []; fix: [item: PdfBatchItem]; clear: [] }>();

const STATUS: Record<BatchStatus, { tone: "neutral" | "good" | "warn" | "info"; label: string }> = {
  imported: { tone: "good", label: "Imported" },
  already: { tone: "neutral", label: "Already here" },
  fix: { tone: "warn", label: "Needs fixing" },
  not_read: { tone: "neutral", label: "Not read" },
  reading: { tone: "info", label: "Reading" },
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const credits = (n: number) => Math.round(n).toLocaleString("en-US");
const signed = (v: number) => `${v < 0 ? "−" : ""}${money(Math.abs(v))}`;
const done = computed(() => props.items.length - props.left - props.items.filter((i) => i.status === "reading").length);
const title = (i: PdfBatchItem) => (i.span?.periodStart && i.span.periodEnd ? `${fdate(i.span.periodStart)} to ${fdate(i.span.periodEnd)}` : i.name);
</script>

<template>
  <div class="space-y-3 text-sm t-text" data-testid="pdf-batch">
    <div v-if="running" class="space-y-2" data-testid="batch-running">
      <p role="status">{{ stopping ? "Stopping after this month." : `Reading ${done + 1} of ${items.length}. Keep this page open.` }}</p>
      <AppButton type="button" size="sm" variant="outline" :disabled="stopping" data-testid="batch-stop" @click="emit('stop')">Stop</AppButton>
    </div>
    <div v-else-if="left" class="space-y-2" data-testid="batch-start">
      <p v-if="unread" data-testid="batch-cost">
        {{ count(unread, "statement") }} to read, about {{ credits(unread * PDF_READ_CREDITS) }} AI credits
        ({{ credits(PDF_READ_CREDITS) }} each; longer statements cost more).
        <template v-if="!started">The assistant leaves out account and reference numbers, and each month that adds up is imported.</template>
      </p>
      <div class="flex items-center gap-2">
        <AppButton type="button" size="sm" variant="outline" data-testid="batch-run" @click="emit('run')">
          {{ !unread ? `Import the ${left} Left` : started ? `Read the ${unread} Left` : `Read ${count(unread, "Statement")}` }}
        </AppButton>
        <!-- Importing months already read is free; only a read spends. -->
        <AiSpendMark v-if="unread" />
      </div>
    </div>
    <p v-if="stopped" role="alert" class="text-destructive" data-testid="batch-stopped">{{ stopped }}</p>
    <p v-if="spent" class="t-text-muted tabular-nums" data-testid="batch-spent">{{ credits(spent) }} AI credits used.</p>

    <ul v-if="gaps.length" class="space-y-1 text-warning" data-testid="batch-gaps">
      <li v-for="g in gaps" :key="g.periodStart">
        The statement from {{ fdate(g.periodStart) }} opens at {{ signed(g.opening) }}, but the one before it, to {{ fdate(g.previousEnd) }}, closed at {{ signed(g.previousClosing) }}: a month may be missing.
      </li>
    </ul>

    <ul class="divide-y t-border">
      <li v-for="i in items" :key="i.id" class="py-2 flex items-start gap-3" data-testid="batch-month" :data-status="i.status">
        <div class="min-w-0 flex-1">
          <p class="truncate">{{ title(i) }}</p>
          <p v-if="i.note" class="t-text-muted">{{ i.note }}</p>
        </div>
        <AppStatusDot :tone="STATUS[i.status].tone" :label="STATUS[i.status].label" />
        <AppButton v-if="i.status === 'fix'" type="button" size="sm" variant="ghost" :disabled="running" data-testid="batch-fix" @click="emit('fix', i)">Fix</AppButton>
      </li>
    </ul>

    <AppButton v-if="!running" type="button" size="sm" variant="ghost" data-testid="batch-clear" @click="emit('clear')">Upload Something Else</AppButton>
  </div>
</template>
