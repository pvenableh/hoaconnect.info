<!--
  Review — the assistant's suggestions for past rows (docs/plan-past-books-worksheet.md
  §2.2a, PB.8a): each with its reason, ticked to accept unless the routes would
  refuse it as it stands; Edit opens the row's editor with the suggestion
  filled in; Reject drops it. Nothing is saved until Accept, which is one
  `lines/bulk` request for every ticked row. The things to look at open their
  rows.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import { lineSummary, suggestedRowLines, type Names, type PastRow, type ReviewAnswer } from "./past-years";

const props = defineProps<{
  answer: ReviewAnswer;
  rows: PastRow[];
  names: Names;
  /** The ticked rows are being written. */
  saving?: boolean;
  serverError?: string;
}>();
const emit = defineEmits<{ accept: [rowIds: string[]]; edit: [rowId: string]; reject: [rowId: string]; open: [rowId: string]; close: [] }>();

const rowOf = (id: string) => props.rows.find((r) => r.id === id) ?? null;
const rowText = (id: string) => {
  const r = rowOf(id);
  return r ? `${fdate(r.date)} ${r.name}` : "A row";
};
const amountText = (id: string) => {
  const r = rowOf(id);
  return r ? `${r.amount < 0 ? "−" : "+"}${money(Math.abs(r.amount))}` : "";
};

/** Ticked to accept: every suggestion the routes would take as it stands. */
const ticked = ref<string[]>(props.answer.suggestions.filter((s) => !s.problem).map((s) => s.rowId));
watch(
  () => props.answer.suggestions.map((s) => s.rowId),
  (ids) => (ticked.value = ticked.value.filter((id) => ids.includes(id))),
);
const toggle = (id: string) => (ticked.value = ticked.value.includes(id) ? ticked.value.filter((x) => x !== id) : [...ticked.value, id]);
const ready = computed(() => props.answer.suggestions.filter((s) => !s.problem));
const allTicked = computed(() => !!ready.value.length && ready.value.every((s) => ticked.value.includes(s.rowId)));
const toggleAll = () => (ticked.value = allTicked.value ? [] : ready.value.map((s) => s.rowId));

const summaryOf = (s: ReviewAnswer["suggestions"][number]) => suggestedRowLines(s).map((l) => lineSummary(l, props.names)).join(" · ");
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
</script>

<template>
  <section class="ios-card p-4 space-y-3" data-testid="review-proposal">
    <div class="space-y-1">
      <h2 class="type-card t-text">The assistant's suggestions</h2>
      <p class="text-sm t-text-muted">
        Reviewed {{ plural(answer.reviewed, "row", "rows") }}: {{ plural(answer.suggestions.length, "suggestion", "suggestions") }}<template v-if="answer.unexplained">, {{ answer.unexplained.toLocaleString("en-US") }} left for you</template>.
        Nothing is saved until you accept.
      </p>
      <p v-if="answer.more" class="text-sm t-text-muted">{{ plural(answer.more, "more row was", "more rows were") }} not reviewed. Review again for them.</p>
    </div>

    <details v-if="answer.lookAt.length" class="text-sm" open data-testid="review-look-at">
      <summary class="cursor-pointer t-text">{{ plural(answer.lookAt.length, "thing to look at", "things to look at") }}</summary>
      <ul class="mt-1 space-y-1">
        <li v-for="(l, i) in answer.lookAt" :key="i" class="t-text-muted">
          {{ l.text }}
          <template v-for="id in l.rowIds" :key="id">
            <AppButton type="button" variant="link" size="sm" class="h-auto p-0 ml-2" @click="emit('open', id)">{{ rowText(id) }}</AppButton>
          </template>
        </li>
      </ul>
    </details>

    <label v-if="ready.length > 1" class="flex items-center gap-2 text-sm">
      <input type="checkbox" :checked="allTicked" data-testid="review-tick-all" @change="toggleAll">
      Accept all that are ready
    </label>

    <ul v-if="answer.suggestions.length" class="divide-y text-sm" data-testid="review-suggestions">
      <li v-for="s in answer.suggestions" :key="s.rowId" class="py-2 flex items-start gap-3" :data-review-row="s.rowId">
        <input
          type="checkbox"
          class="mt-1"
          :checked="ticked.includes(s.rowId)"
          :disabled="!!s.problem"
          :aria-label="`Accept the suggestion for ${rowText(s.rowId)}`"
          @change="toggle(s.rowId)"
        >
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="flex flex-wrap items-baseline gap-x-3 t-text">
            <span class="min-w-0 flex-1 truncate">{{ rowText(s.rowId) }}</span>
            <span class="tabular-nums font-medium">{{ amountText(s.rowId) }}</span>
          </p>
          <p class="t-text">Suggested by the assistant: {{ summaryOf(s) }}</p>
          <p class="t-text-muted">{{ s.reason }}</p>
          <p v-for="(w, i) in s.why" :key="i" class="text-xs t-text-muted">{{ w }}</p>
          <p v-if="s.problem" class="text-xs text-warning" data-testid="review-problem">{{ s.problem }} Edit it to accept.</p>
        </div>
        <div class="flex shrink-0 gap-1">
          <AppButton type="button" size="sm" variant="ghost" data-testid="review-edit" @click="emit('edit', s.rowId)">Edit</AppButton>
          <AppButton type="button" size="sm" variant="ghost" data-testid="review-reject" @click="emit('reject', s.rowId)">Reject</AppButton>
        </div>
      </li>
    </ul>
    <p v-else class="text-sm t-text-muted">The assistant had nothing to suggest for these rows.</p>

    <p v-if="serverError" class="text-sm text-destructive" role="alert">{{ serverError }}</p>
    <div class="flex flex-wrap gap-2">
      <AppButton size="sm" :saving="saving" :disabled="!ticked.length" data-testid="review-accept" @click="emit('accept', [...ticked])">
        Accept {{ ticked.length }} {{ ticked.length === 1 ? "Row" : "Rows" }}
      </AppButton>
      <AppButton size="sm" variant="ghost" @click="emit('close')">Put Away</AppButton>
    </div>
  </section>
</template>
