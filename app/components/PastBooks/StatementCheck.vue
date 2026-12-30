<!--
  StatementCheck — what importing a statement would do
  (docs/spec-past-books.md §2, §14): why it is refused, the add-up, the counts,
  what is left out, and, on a linked account, what the bank feed and the
  statement do not share. Shown by the upload sheet and the wizard's fix screen.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import type { StatementPreview } from "./past-books";

const props = defineProps<{ preview: StatementPreview; ticked: readonly number[]; busy: boolean; keepEarlier: boolean }>();
const emit = defineEmits<{ tick: [line: number, on: boolean]; "leave-earlier": [on: boolean]; "only-earlier": [] }>();

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const everyRowLate = computed(() => props.preview.afterStart.length >= props.preview.rowCount);
const signed = (v: number) => `${v < 0 ? "−" : ""}${money(Math.abs(v))}`;
/** What the rows add, from the proof: closing − opening − gap. */
const rowsSum = computed(() => {
  const p = props.preview;
  if (!p.proof || p.opening == null || p.closing == null) return 0;
  return Math.round((p.closing - p.opening - p.proof.gap) * 100) / 100;
});
</script>

<template>
  <div class="space-y-4">
    <div v-if="preview.state === 'after_start'" class="space-y-2 text-sm" data-testid="upload-after-start">
      <p v-if="everyRowLate" class="text-destructive">Every row in this file is dated on or after {{ fdate(preview.startDate) }}, when your books start, so there is nothing to upload here.</p>
      <template v-else>
        <p class="text-destructive">{{ count(preview.afterStart.length, "row") }} {{ preview.afterStart.length === 1 ? "is" : "are" }} dated on or after {{ fdate(preview.startDate) }}, when your books start. Those belong in your books, not here.</p>
        <AppButton type="button" size="sm" variant="outline" :disabled="busy" data-testid="upload-only-earlier" @click="emit('only-earlier')">Upload Only the Earlier Rows</AppButton>
      </template>
    </div>

    <div v-if="preview.state === 'year_refused'" role="alert" class="space-y-1 text-sm text-destructive" data-testid="upload-year-refused">
      <p v-for="y in preview.years ?? []" :key="y.year">{{ y.message }}</p>
    </div>

    <label v-if="preview.stray && preview.earlierFrom" class="flex items-start gap-2 text-sm t-text" data-testid="upload-stray">
      <input type="checkbox" class="mt-1" :checked="!keepEarlier" :disabled="busy" @change="emit('leave-earlier', ($event.target as HTMLInputElement).checked)">
      <span>Leave out {{ count(preview.stray, "row") }} from before {{ fdate(preview.earlierFrom) }}, so your history starts on the first day of the year.</span>
    </label>

    <p v-if="preview.state === 'does_not_add_up' && preview.proof" role="alert" class="text-sm text-destructive tabular-nums" data-testid="upload-gap">
      This statement does not add up: it starts at {{ signed(preview.opening ?? 0) }}, its rows add {{ signed(rowsSum) }}, and it ends at {{ signed(preview.closing ?? 0) }} ({{ signed(preview.proof.gap) }}).
      <template v-if="preview.proof.jump"> {{ preview.proof.jump.text }}</template>
    </p>

    <div v-if="preview.state === 'ready' || preview.state === 'does_not_add_up'" class="space-y-3 text-sm t-text">
      <p v-if="preview.state === 'ready'" class="tabular-nums" data-testid="upload-adds-up">
        <AppStatusDot tone="good" label="Adds up" />
        {{ fdate(preview.periodStart) }} to {{ fdate(preview.periodEnd) }}: {{ signed(preview.opening ?? 0) }} to {{ signed(preview.closing ?? 0) }}.
      </p>
      <p v-if="preview.state === 'ready'" data-testid="upload-counts">
        {{ count(preview.toWrite, "new row") }} to import.
        <template v-if="preview.alreadyHere">{{ count(preview.alreadyHere, "row") }} {{ preview.alreadyHere === 1 ? "is" : "are" }} already here.</template>
      </p>
      <p v-if="preview.leftOut?.pending" data-testid="upload-pending">
        {{ preview.leftOut.pending === 1
          ? "1 row is still pending at the bank and was left out. It will come in with your next download."
          : `${preview.leftOut.pending} rows are still pending at the bank and were left out. They will come in with your next download.` }}
      </p>
      <p v-if="preview.leftOut?.later" data-testid="upload-later">
        {{ count(preview.leftOut.later, "row") }} dated {{ fdate(preview.laterFrom ?? null) }} or later {{ preview.leftOut.later === 1 ? "was" : "were" }} left out.
      </p>

      <div v-if="preview.notInFeed.length" class="space-y-1" data-testid="upload-not-in-feed">
        <p class="font-medium">Not in the bank feed</p>
        <p class="text-xs t-text-muted">The feed starts {{ fdate(preview.feedFrom) }}. Tick only rows the feed is missing.</p>
        <label v-for="r in preview.notInFeed" :key="r.line" class="flex items-start gap-2">
          <input type="checkbox" class="mt-1" :checked="ticked.includes(r.line)" :data-line="r.line" @change="emit('tick', r.line, ($event.target as HTMLInputElement).checked)">
          <span class="min-w-0 flex-1 truncate">{{ fdate(r.date) }} · {{ r.name }}</span>
          <span class="tabular-nums">{{ signed(r.amount) }}</span>
        </label>
      </div>

      <div v-if="preview.notOnStatement.length" class="space-y-1" data-testid="upload-not-on-statement">
        <p class="font-medium">In the feed, not on this statement</p>
        <ul class="t-text-muted tabular-nums">
          <li v-for="r in preview.notOnStatement" :key="r.id">{{ fdate(r.date) }} · {{ r.name }} · {{ signed(r.amount) }}</li>
        </ul>
      </div>

      <slot />
    </div>
  </div>
</template>
