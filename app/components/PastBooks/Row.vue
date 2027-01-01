<!--
  Row — one past bank row in the list (docs/spec-past-books.md §14): date,
  what the bank says, the amount, what it is labelled as, and the one thing to
  do with it. The list owns the keys; the row is focusable.

  PB.11: its notes' count for whoever may note; a past books helper who may
  suggest gets Suggest on a row not yet labelled.
  PB.11a: a helper's suggestion has Confirm only for those who may confirm it;
  everyone else reads who can.

  One main button (Label, Change or View), with writing a note and asking
  behind one press (`NoteOrAsk`, docs/plan-past-years-simpler.md change 6). A
  row with a note or a question says so, and pressing that opens the notes. On
  a phone the buttons share the line with the row's state.
-->
<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";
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
  /** Files on the row: an invoice, a receipt, a check image. */
  fileCount?: number;
  canAttach?: boolean;
  /** May put a question about the row to someone. */
  canAsk?: boolean;
  selectable?: boolean;
  selected?: boolean;
  open?: boolean;
  /** This row's Confirm is being written. */
  saving?: boolean;
}>();
const emit = defineEmits<{ open: []; toggle: [shift: boolean]; confirm: []; notes: []; ask: [] }>();
const [DefineState, StateLine] = createReusableTemplate();
const [DefineActions, RowActions] = createReusableTemplate();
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
const opens = computed(() => props.editable || props.suggestable || props.locked);
const acts = computed(() => !!(opens.value || props.canNote || canConfirm.value || props.canAsk));
/** A press area 44px tall on a mark the size of its words. */
const markClass = "relative h-auto p-0 text-xs font-medium after:absolute after:-inset-x-1.5 after:-inset-y-3.5";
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
    <DefineState>
      <div class="flex min-w-0 flex-wrap items-center gap-x-3">
        <AppStatusDot :tone="STATE_DOTS[state].tone" :label="STATE_DOTS[state].label" />
        <template v-if="noteCount">
          <AppButton v-if="canNote" type="button" variant="link" size="sm" :class="markClass" :aria-expanded="notesOpen" data-testid="row-note-count" @click.stop="emit('notes')">{{ noteCount }} {{ noteCount === 1 ? "note" : "notes" }}</AppButton>
          <span v-else class="text-xs t-text-muted" data-testid="row-note-count">{{ noteCount }} {{ noteCount === 1 ? "note" : "notes" }}</span>
        </template>
        <AppButton v-if="fileCount && canNote" type="button" variant="link" size="sm" :class="markClass" :aria-expanded="notesOpen" data-testid="row-file-count" @click.stop="emit('notes')">{{ fileCount }} {{ fileCount === 1 ? "file" : "files" }}</AppButton>
        <template v-if="mark">
          <AppButton v-if="canNote" type="button" variant="link" size="sm" :class="markClass" :aria-expanded="notesOpen" data-testid="row-question-mark" @click.stop="emit('notes')">{{ mark }}</AppButton>
          <span v-else class="text-xs t-text-muted" data-testid="row-question-mark">{{ mark }}</span>
        </template>
      </div>
    </DefineState>
    <DefineActions>
      <AppButton v-if="canConfirm" type="button" size="sm" :class="phone ? 'min-h-11' : ''" :saving="saving" data-testid="row-confirm" @click="emit('confirm')">Confirm</AppButton>
      <PastBooksNoteOrAsk
        :can-note="canNote"
        :can-ask="canAsk"
        :can-attach="canAttach"
        :notes-open="notesOpen"
        :about="`${fdate(row.date)}, ${row.name}`"
        :phone="phone"
        @notes="emit('notes')"
        @ask="emit('ask')"
      />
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
    </DefineActions>

    <div class="flex items-start gap-3">
      <label v-if="selectable" class="-m-2 flex cursor-pointer self-stretch p-2 select-none" @click="shift = $event.shiftKey">
        <input
          type="checkbox"
          class="mt-0.5 size-4"
          :checked="selected"
          :aria-label="`Select ${fdate(row.date)} ${row.name}`"
          @change="emit('toggle', shift)"
        >
      </label>
      <div class="min-w-0 flex-1 space-y-0.5" :class="opens && !phone ? 'cursor-pointer' : ''" @click="opens && !phone && emit('open')">
        <p class="flex flex-wrap items-baseline gap-x-3 text-sm t-text">
          <span class="tabular-nums t-text-muted">{{ fdate(row.date) }}</span>
          <!-- A phone gives the name its own lines: what tells payers apart is at its end. -->
          <span class="min-w-0" :class="phone ? 'order-last line-clamp-3 basis-full break-words' : 'flex-1 truncate'">{{ row.name }}</span>
          <span class="tabular-nums font-medium" :class="phone && 'ml-auto'">{{ amount }}</span>
        </p>
        <p v-if="row.bankNote" class="text-xs t-text-muted" data-testid="row-bank-note">{{ row.bankNote }}</p>
        <p v-if="summary" class="text-xs t-text-muted" data-testid="row-summary">{{ summary }}</p>
        <p v-if="row.projects?.length" class="text-xs t-text-muted" data-testid="row-projects">For the project: {{ row.projects.map((p) => p.title).join(", ") }}</p>
        <p v-if="through" class="text-xs t-text-muted" data-testid="row-through">{{ through }}</p>
        <p v-if="reason" class="text-xs t-text-muted" data-testid="row-reason">{{ reason }}</p>
        <p v-if="waiting" class="text-xs t-text-muted" data-testid="row-who-confirms">{{ HELPER_CONFIRM_TEXT }}</p>
        <p v-if="row.afterSharing" class="text-xs t-text-muted" data-testid="row-after-sharing">Labelled after sharing, {{ fdate(row.afterSharing.at.slice(0, 10)) }}, by {{ row.afterSharing.by }}</p>
        <div v-if="phone && acts" class="flex flex-wrap items-center justify-between gap-x-2">
          <StateLine />
          <div class="ml-auto flex flex-wrap justify-end gap-1"><RowActions /></div>
        </div>
        <StateLine v-else />
      </div>
      <div v-if="!phone && acts" class="flex shrink-0 flex-wrap justify-end gap-2"><RowActions /></div>
    </div>
  </li>
</template>
