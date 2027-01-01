<!--
  Row — one past bank row in the list (docs/spec-past-books.md §14): date,
  what the bank says, the amount, what it is labelled as, and the one thing to
  do with it. The list owns the keys; the row is focusable.

  PB.11: its notes' count and a Notes button for whoever may note; a past
  books helper who may suggest gets Suggest on a row not yet labelled.
  PB.11a: a helper's suggestion has Confirm only for those who may confirm it;
  everyone else reads who can.
  §14.5: an asker has Ask, and a row with a question not yet closed says so. On
  a phone the buttons then go under the words.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import { HELPER_CONFIRM_TEXT, isOpenHelperSuggestion } from "#core/shared/bank/past-helpers";
import { rowMark } from "./open-questions";
import { lineSummary, stateOf, STATE_DOTS, type Names, type PastRow, suggestionLines } from "./past-years";

const props = defineProps<{
  row: PastRow;
  names: Names;
  /** "Paid from …" or "Received in …": the money moved through another fund's account. */
  through?: string | null;
  phone?: boolean;
  /** Labelling is possible: the person may, and the year is open. */
  editable?: boolean;
  /** May confirm a helper's suggestion, and the year is open (PB.11a). */
  confirmsHelper?: boolean;
  /** A helper may suggest on this row (the year open, nothing confirmed on it). */
  suggestable?: boolean;
  /** It is labelled and its month is shared with owners: it opens to read only. */
  locked?: boolean;
  /** May leave notes on rows. */
  canNote?: boolean;
  notesOpen?: boolean;
  /** May put a question about the row to someone. */
  canAsk?: boolean;
  selectable?: boolean;
  selected?: boolean;
  open?: boolean;
  /** This row's Confirm is being written. */
  saving?: boolean;
}>();
const emit = defineEmits<{ open: []; toggle: [shift: boolean]; confirm: []; notes: []; ask: [] }>();
/** Shift held on the box: tick the run of rows from the last one. */
const shift = ref(false);

const state = computed(() => stateOf(props.row));
const amount = computed(() => `${props.row.amount < 0 ? "−" : "+"}${money(Math.abs(props.row.amount))}`);
/** "Suggested: Unit 7 · Owner payment", and who suggested it when a helper did. */
const summary = computed(() => {
  if (!props.row.lines.length) {
    if (props.row.suggestion) return `Suggested: ${suggestionLines(props.row.suggestion).map((l) => lineSummary(l, props.names)).join(" · ")}`;
    return props.row.unit ? `Home already chosen: ${props.names.unit(props.row.unit)}` : "";
  }
  const shown = props.row.lines.slice(0, 3).map((l) => lineSummary(l, props.names));
  if (props.row.lines.length > 3) shown.push(`${props.row.lines.length - 3} more`);
  const by = state.value === "suggested" ? props.row.lines.find((l) => l.suggestedBy)?.suggestedBy : null;
  return `${state.value === "suggested" ? "Suggested: " : ""}${shown.join(" · ")}${by ? ` · by ${by}` : ""}`;
});
/** Why it was suggested, while the suggestion is not yet counted. */
const reason = computed(() => {
  if (!props.row.lines.length) return props.row.suggestion?.suggestedReason ?? null;
  return state.value === "suggested" ? (props.row.lines.find((l) => l.suggestedReason)?.suggestedReason ?? null) : null;
});
const actionLabel = computed(() => (props.locked ? "View" : props.editable ? (props.row.lines.length ? "Change" : "Label") : props.row.lines.length ? "Change Suggestion" : "Suggest"));
const fromHelper = computed(() => state.value === "suggested" && props.row.lines.some(isOpenHelperSuggestion));
const canConfirm = computed(() => state.value === "suggested" && (fromHelper.value ? props.confirmsHelper : props.editable));
/** Said to whoever sees a helper's suggestion and may not confirm it. */
const waiting = computed(() => fromHelper.value && !props.confirmsHelper);
const noteCount = computed(() => props.row.notes?.length ?? 0);
const mark = computed(() => rowMark(props.row.questions));
/** Three buttons do not fit beside a phone's row. */
const below = computed(() => !!props.phone && !!props.canAsk);
const opens = computed(() => props.editable || props.suggestable || props.locked);
</script>

<template>
  <li
    :tabindex="0"
    class="px-3 py-3 sm:px-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :class="open || selected ? 'bg-muted/60' : ''"
    :data-row="row.id"
    :aria-selected="selectable ? selected : undefined"
    :aria-label="`${fdate(row.date)}, ${row.name}, ${amount}, ${STATE_DOTS[state].label}${through ? `, ${through}` : ''}`"
  >
    <div class="flex items-start gap-3" :class="below ? 'flex-wrap' : ''">
      <label v-if="selectable" class="-m-2 flex cursor-pointer self-stretch p-2 select-none" @click="shift = $event.shiftKey">
        <input
          type="checkbox"
          class="mt-0.5 size-4"
          :checked="selected"
          :aria-label="`Select ${fdate(row.date)} ${row.name}`"
          @change="emit('toggle', shift)"
        >
      </label>
      <div class="min-w-0 flex-1 space-y-0.5" :class="[opens && !phone ? 'cursor-pointer' : '', below ? 'basis-full' : '']" @click="opens && !phone && emit('open')">
        <p class="flex flex-wrap items-baseline gap-x-3 text-sm t-text">
          <span class="tabular-nums t-text-muted">{{ fdate(row.date) }}</span>
          <span class="min-w-0 flex-1 truncate">{{ row.name }}</span>
          <span class="tabular-nums font-medium">{{ amount }}</span>
        </p>
        <p v-if="row.bankNote" class="text-xs t-text-muted" data-testid="row-bank-note">{{ row.bankNote }}</p>
        <p v-if="summary" class="text-xs t-text-muted" data-testid="row-summary">{{ summary }}</p>
        <p v-if="through" class="text-xs t-text-muted" data-testid="row-through">{{ through }}</p>
        <p v-if="reason" class="text-xs t-text-muted" data-testid="row-reason">{{ reason }}</p>
        <p v-if="waiting" class="text-xs t-text-muted" data-testid="row-who-confirms">{{ HELPER_CONFIRM_TEXT }}</p>
        <p v-if="row.afterSharing" class="text-xs t-text-muted" data-testid="row-after-sharing">Labelled after sharing, {{ fdate(row.afterSharing.at.slice(0, 10)) }}, by {{ row.afterSharing.by }}</p>
        <div class="flex flex-wrap items-center gap-x-3">
          <AppStatusDot :tone="STATE_DOTS[state].tone" :label="STATE_DOTS[state].label" />
          <span v-if="noteCount" class="text-xs t-text-muted" data-testid="row-note-count">{{ noteCount }} {{ noteCount === 1 ? "note" : "notes" }}</span>
          <span v-if="mark" class="text-xs t-text-muted" data-testid="row-question-mark">{{ mark }}</span>
        </div>
      </div>
      <div v-if="opens || canNote || canConfirm || canAsk" class="flex shrink-0 flex-wrap justify-end gap-2" :class="below ? 'w-full' : ''">
        <AppButton v-if="canConfirm" type="button" size="sm" :saving="saving" data-testid="row-confirm" @click="emit('confirm')">Confirm</AppButton>
        <AppButton
          v-if="opens"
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
        <AppButton
          v-if="canAsk"
          type="button"
          size="sm"
          variant="ghost"
          :class="phone ? 'min-h-11' : ''"
          :aria-label="`Ask about ${fdate(row.date)}, ${row.name}`"
          data-testid="row-ask"
          @click="emit('ask')"
        >
          Ask
        </AppButton>
        <AppButton
          v-if="canNote"
          type="button"
          size="sm"
          variant="ghost"
          :class="phone ? 'min-h-11' : ''"
          :aria-expanded="notesOpen"
          data-testid="row-notes"
          @click="emit('notes')"
        >
          Notes
        </AppButton>
      </div>
    </div>
  </li>
</template>
