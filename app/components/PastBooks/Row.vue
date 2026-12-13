<!--
  Row — one past bank row in the list (docs/spec-past-books.md §14): date,
  what the bank says, the amount, what it is labelled as, and the one thing to
  do with it. The list owns the keys; the row is focusable.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import { lineSummary, stateOf, STATE_DOTS, type Names, type PastRow } from "./past-years";

const props = defineProps<{
  row: PastRow;
  names: Names;
  phone?: boolean;
  /** Labelling is possible: the person may, and the year is open. */
  editable?: boolean;
  selectable?: boolean;
  selected?: boolean;
  open?: boolean;
  saving?: boolean;
}>();
const emit = defineEmits<{ open: []; toggle: []; confirm: [] }>();

const state = computed(() => stateOf(props.row));
const amount = computed(() => `${props.row.amount < 0 ? "−" : "+"}${money(Math.abs(props.row.amount))}`);
/** "Suggested: Unit 7 · Owner payment". */
const summary = computed(() => {
  if (!props.row.lines.length) return props.row.unit ? `Home already chosen: ${props.names.unit(props.row.unit)}` : "";
  const shown = props.row.lines.slice(0, 3).map((l) => lineSummary(l, props.names));
  if (props.row.lines.length > 3) shown.push(`${props.row.lines.length - 3} more`);
  return `${state.value === "suggested" ? "Suggested: " : ""}${shown.join(" · ")}`;
});
const actionLabel = computed(() => (props.row.lines.length ? "Change" : "Label"));
</script>

<template>
  <li
    :tabindex="0"
    class="px-3 py-3 sm:px-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :data-row="row.id"
    :aria-selected="selectable ? selected : undefined"
    :aria-label="`${fdate(row.date)}, ${row.name}, ${amount}, ${STATE_DOTS[state].label}`"
  >
    <div class="flex items-start gap-3">
      <input
        v-if="selectable"
        type="checkbox"
        class="mt-1"
        :checked="selected"
        :aria-label="`Select ${fdate(row.date)} ${row.name}`"
        @change="emit('toggle')"
      >
      <div class="min-w-0 flex-1 space-y-0.5" :class="editable && !phone ? 'cursor-pointer' : ''" @click="editable && !phone && emit('open')">
        <p class="flex flex-wrap items-baseline gap-x-3 text-sm t-text">
          <span class="tabular-nums t-text-muted">{{ fdate(row.date) }}</span>
          <span class="min-w-0 flex-1 truncate">{{ row.name }}</span>
          <span class="tabular-nums font-medium">{{ amount }}</span>
        </p>
        <p v-if="summary" class="text-xs t-text-muted" data-testid="row-summary">{{ summary }}</p>
        <AppStatusDot :tone="STATE_DOTS[state].tone" :label="STATE_DOTS[state].label" />
      </div>
      <div v-if="editable" class="flex shrink-0 gap-2">
        <AppButton v-if="state === 'suggested'" type="button" size="sm" :disabled="saving" data-testid="row-confirm" @click="emit('confirm')">Confirm</AppButton>
        <AppButton
          type="button"
          size="sm"
          :variant="state === 'unlabelled' ? 'outline' : 'ghost'"
          :class="phone ? 'min-h-11' : ''"
          :aria-expanded="open"
          data-testid="row-label"
          @click="emit('open')"
        >
          {{ actionLabel }}
        </AppButton>
      </div>
    </div>
  </li>
</template>
