<!--
  RowList — a past year's rows: the view tabs (All, To do, Money in, Money
  out), the filters with "Show only", search, ticking,
  and the list itself with its desk keys (docs/spec-past-books.md §14). The
  Worksheet writes; this only says what was pressed. Notes and the row's own
  editor go under a row through the `under` slot, and `above` sits between the
  search and the list.

  On a phone the search and Filter share a line, the views are inside Filter,
  and a view other than All shows as a chip (change 8).

  The tick tools show once the list is searched, narrowed to one payee or
  ticked (docs/plan-past-years-simpler.md, change 7): an untouched list is the
  search, Filter and the rows.
-->
<script setup lang="ts">
import { createReusableTemplate, useIntersectionObserver } from "@vueuse/core";
import { accountLabel, money } from "~/components/Bank/bank";
import { groupByPayee, groupIdOf, isStillToExplain } from "#core/shared/bank/past-payees";
import { MAX_QUESTION_ROWS } from "#core/shared/bank/open-questions";
import {
  SHOWS, VIEWS, emptyFilters, matchesFilters, monthLabel, repeatedAmounts, toCents, visibleRows,
  type Names, type PastRow, type RowFilters, type ViewKey, type YearAnswer,
} from "./past-years";

const props = defineProps<{
  data: YearAnswer;
  names: Names;
  /** The rows the view and filters keep, and the page of them drawn. */
  visible: PastRow[];
  shown: PastRow[];
  filters: RowFilters;
  /** What the `only` chip says. */
  onlyText: string;
  /** A question's rows in other years. */
  otherYears: Array<{ year: number; n: number }>;
  phone: boolean;
  /** The form sits beside the rows. */
  side: boolean;
  editable: boolean;
  selectable: boolean;
  tickable: (r: PastRow) => boolean;
  locked: (r: PastRow) => boolean;
  canAsk: boolean;
  bulkOpen: boolean;
  splitting: boolean;
  openId: string | null;
  /** What each row is shown as. */
  rowProps: (r: PastRow) => Record<string, unknown>;
}>();
const emit = defineEmits<{
  open: [id: string];
  /** `h` or `c` on a row: its form, at the home or the category. */
  field: [id: string, field: "home" | "category"];
  toggleOpen: [id: string];
  confirm: [row: PastRow];
  notes: [id: string];
  ask: [rows: PastRow[]];
  year: [year: number];
  split: [];
  bulk: [];
}>();

const view = defineModel<ViewKey>("view", { required: true });
const selected = defineModel<string[]>("selected", { required: true });
const limit = defineModel<number>("limit", { required: true });

// ── Views and filters ───────────────────────────────────────────────────────

const rows = computed(() => props.data.rows);
const tabs = computed(() => VIEWS.map((v) => ({ value: v.key, label: v.label, count: rows.value.filter((r) => v.keep(r) && matchesFilters(r, props.filters, props.names)).length })));
/** Each "Show only" choice, with the rows it would show in this view and these filters. */
const shows = computed(() => {
  const here = visibleRows(rows.value, view.value, { ...props.filters, show: "" }, props.names);
  return SHOWS.map((s) => ({ ...s, count: here.filter(s.keep).length })).filter((s) => !s.whenAny || s.count || props.filters.show === s.key);
});
const months = computed(() => [...new Set(rows.value.map((r) => r.date.slice(0, 7)))].sort());
const payeeName = (id: string) => {
  const mine = rows.value.filter((r) => groupIdOf(r) === id);
  return groupByPayee(mine.map((r) => ({ ...r, lines: [] })))[0]?.label ?? "One payee";
};
const chips = computed(() => {
  const f = props.filters;
  const a = props.data.accounts.find((x) => x.id === f.account);
  return [
    { key: "account", label: a ? accountLabel(a) : "" },
    { key: "unit", label: f.unit ? props.names.unit(f.unit) : "" },
    { key: "fund", label: f.fund ? props.names.fund(f.fund) : "" },
    { key: "month", label: f.month ? monthLabel(f.month) : "" },
    { key: "payee", label: f.payee ? payeeName(f.payee) : "" },
    { key: "only", label: f.only ? props.onlyText : "" },
    { key: "show", label: SHOWS.find((s) => s.key === f.show)?.label ?? "" },
    { key: "explain", label: f.explain ? "Still to explain" : "" },
  ].filter((c) => f[c.key as keyof RowFilters]);
});
/** A phone has no view tabs, so the view is a filter there. */
const phoneChips = computed(() => {
  const tab = props.phone && view.value !== "all" ? VIEWS.find((v) => v.key === view.value) : undefined;
  return tab ? [{ key: "view", label: tab.label }, ...chips.value] : chips.value;
});
// The Worksheet's own reactive object: other panels narrow the list through it.
const filter = computed(() => props.filters);
const clearFilter = (key: string) => {
  if (key === "view") view.value = "all";
  else filter.value[key as keyof RowFilters] = "";
};
const clearFilters = () => {
  if (props.phone) view.value = "all";
  Object.assign(filter.value, emptyFilters());
};
/** The one Filter sheet, on its own line or beside the search. */
const [DefineFilters, Filters] = createReusableTemplate();

// ── Selection ───────────────────────────────────────────────────────────────

/** The row last ticked: shift-click ticks from it. */
let anchor = "";
const shownOpen = computed(() => props.shown.filter(props.tickable));
function toggle(id: string, shift = false) {
  if (!rows.value.some((r) => r.id === id && props.tickable(r))) return;
  const was = listTop();
  const on = !selected.value.includes(id);
  const at = shownOpen.value.findIndex((r) => r.id === id);
  const from = shift ? shownOpen.value.findIndex((r) => r.id === anchor) : -1;
  const run = from < 0 ? [id] : shownOpen.value.slice(Math.min(from, at), Math.max(from, at) + 1).map((r) => r.id);
  selected.value = on ? [...new Set([...selected.value, ...run])] : selected.value.filter((x) => !run.includes(x));
  anchor = id;
  void keepPlace(was);
}
/** The tick tools come and go above the list; the rows stay where they are. */
const listTop = () => list.value?.getBoundingClientRect().top ?? 0;
async function keepPlace(was: number) {
  await nextTick();
  const moved = list.value ? listTop() - was : 0;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });
}
async function clearTicks() {
  const was = listTop();
  selected.value = [];
  await keepPlace(was);
  // The button went with the ticks.
  top.value?.parentElement?.querySelector<HTMLElement>('[data-testid="row-search"]')?.focus({ preventScroll: true });
}
const selectedRows = computed(() => rows.value.filter((r) => selected.value.includes(r.id)));
const allSelected = computed(() => !!shownOpen.value.length && shownOpen.value.every((r) => selected.value.includes(r.id)));
const toggleAll = () => (selected.value = allSelected.value ? [] : shownOpen.value.map((r) => r.id));
/** Past the page: every row that matches. */
const selectEvery = () => (selected.value = props.visible.filter(props.tickable).map((r) => r.id));
/** The tick tools show once the list is put to use. */
const inUse = computed(() => !!(selected.value.length || props.filters.search || props.filters.payee));
/** Amounts to tick by, above a searched or one-payee list: dues apart from an assessment. */
const amountPicks = computed(() => (props.editable && props.selectable && (props.filters.search || props.filters.payee) ? repeatedAmounts(props.visible.filter((r) => !props.locked(r))) : []));
const picked = (ids: string[]) => ids.every((id) => selected.value.includes(id));
function pickAmount(ids: string[]) {
  selected.value = picked(ids) ? selected.value.filter((id) => !ids.includes(id)) : [...new Set([...selected.value, ...ids])];
}
// ── Still to explain (E.4) ──

const explainText = computed(() => {
  const n = props.visible.length;
  const total = money(props.visible.reduce((s, r) => s + Math.abs(toCents(r.amount)), 0) / 100);
  const [count, wait, each] = n === 1 ? ["1 row", "It can wait", "it has"] : [`${n.toLocaleString("en-US")} rows`, "They can wait", "each has"];
  return `${count}, ${total}, that the bank gives no name for. ${wait}: everything else can be labelled without ${n === 1 ? "it" : "them"}. The year can't be closed until ${each} an answer. A deposit slip or the month's management report says who paid.`;
});
const nothingToExplain = computed(() => !!props.filters.explain && !rows.value.some(isStillToExplain));

// ── The list and its keys ───────────────────────────────────────────────────

/** The next rows load as the list's end comes into view. */
const more = ref<HTMLElement | null>(null);
useIntersectionObserver(more, ([entry]) => {
  if (entry?.isIntersecting) limit.value += 200;
}, { rootMargin: "600px" });

const list = ref<HTMLElement | null>(null);
const rowEl = (id: string) => list.value?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
const typing = (el: Element) => el.matches("input:not([type='checkbox']), select, textarea, [contenteditable='true']");

function onKeydown(e: KeyboardEvent) {
  if (props.phone || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (target.closest("[data-question-card]")) return;
  const onRow = target.matches("[data-row]");
  const id = target.closest<HTMLElement>("[data-row]")?.dataset.row ?? props.openId;
  if (!id || typing(target)) return;
  if (onRow && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    const at = props.shown.findIndex((r) => r.id === id) + (e.key === "ArrowDown" ? 1 : -1);
    const next = props.shown[at];
    if (next) rowEl(next.id)?.focus();
  } else if (onRow && e.key === "Enter") {
    e.preventDefault();
    emit("open", id);
  } else if (onRow && e.key === " " && props.selectable) {
    e.preventDefault();
    toggle(id);
  } else if (e.key === "h" || e.key === "c") {
    e.preventDefault();
    emit("field", id, e.key === "h" ? "home" : "category");
  }
}

/** The top of the list: its view tabs. */
const top = ref<HTMLElement | null>(null);
defineExpose({ selectEvery, bringUp: async () => { await nextTick(); top.value?.scrollIntoView?.({ block: "start" }); } });

const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <div class="min-w-0 space-y-4">
    <DefineFilters>
      <AppFilterSheet :chips="phoneChips" @remove="clearFilter" @clear="clearFilters">
        <fieldset v-if="phone" data-testid="phone-views">
          <legend class="text-sm font-medium">Show</legend>
          <label v-for="t in tabs" :key="t.value" class="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm">
            <input v-model="view" type="radio" name="py-view" :value="t.value" class="!h-4 !min-h-0 !w-4 shrink-0">
            <span class="flex-1">{{ t.label }}</span>
            <span class="t-text-muted tabular-nums">{{ t.count.toLocaleString("en-US") }}</span>
          </label>
        </fieldset>
        <div class="space-y-1">
          <Label for="py-account">Account</Label>
          <select id="py-account" v-model="filter.account" :class="selectClass">
            <option value="">All accounts</option>
            <option v-for="a in data.accounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
          </select>
        </div>
        <div class="space-y-1">
          <Label for="py-unit">Home</Label>
          <select id="py-unit" v-model="filter.unit" :class="selectClass">
            <option value="">All homes</option>
            <option v-for="u in data.units" :key="u.id" :value="u.id">{{ u.label }}</option>
          </select>
        </div>
        <div v-if="data.fundsOn" class="space-y-1">
          <Label for="py-fund">Fund</Label>
          <select id="py-fund" v-model="filter.fund" :class="selectClass">
            <option value="">All funds</option>
            <option v-for="f in data.funds" :key="f.id" :value="f.id">{{ f.name }}</option>
          </select>
        </div>
        <div class="space-y-1">
          <Label for="py-month">Month</Label>
          <select id="py-month" v-model="filter.month" :class="selectClass">
            <option value="">All months</option>
            <option v-for="m in months" :key="m" :value="m">{{ monthLabel(m) }}</option>
          </select>
        </div>
        <div class="space-y-1">
          <Label for="py-show">Show only</Label>
          <select id="py-show" v-model="filter.show" :class="selectClass">
            <option value="">Every row</option>
            <option v-for="s in shows" :key="s.key" :value="s.key">{{ s.label }} · {{ s.count.toLocaleString("en-US") }}</option>
          </select>
        </div>
      </AppFilterSheet>
    </DefineFilters>

    <!-- A phone: one line, its chips under it. -->
    <div v-if="phone" ref="top" class="flex flex-wrap items-center gap-2 scroll-mt-[calc(var(--app-chrome-h,4rem)+0.5rem)]" data-testid="phone-find">
      <AppInput v-model="filter.search" type="search" class="min-h-[44px] min-w-0 flex-1" placeholder="Name, amount or date" aria-label="Search rows" data-testid="row-search" />
      <Filters />
    </div>
    <template v-else>
      <div ref="top" class="scroll-mt-[calc(var(--app-chrome-h,4rem)+0.5rem)]">
        <AppTabLine v-model="view" :items="tabs" label="Rows" />
      </div>
      <Filters />

      <!-- Search and the tick buttons stay in reach, however far down the list is. -->
      <div class="space-y-2 sticky top-[var(--app-chrome-h,0px)] z-10 t-bg py-2">
        <AppInput v-model="filter.search" type="search" placeholder="Search by name, amount or date" aria-label="Search rows" data-testid="row-search" />
        <div v-if="selectable && visible.length && inUse" class="flex flex-wrap items-center gap-3 text-sm" data-testid="selection-bar">
          <label class="flex items-center gap-2">
            <input type="checkbox" :checked="allSelected" data-testid="select-all" @change="toggleAll">
            Select all shown
          </label>
          <AppButton v-if="editable && (visible.length > shown.length || filters.search)" size="sm" :variant="filters.search && !selected.length ? 'outline' : 'ghost'" data-testid="select-every" @click="selectEvery">Select All {{ visible.length.toLocaleString("en-US") }}{{ filters.search ? (visible.length === 1 ? " Match" : " Matches") : "" }}</AppButton>
          <template v-if="selected.length">
            <span class="tabular-nums" aria-live="polite">{{ selected.length }} selected</span>
            <AppButton v-if="editable && !side && !bulkOpen" size="sm" data-testid="bulk-open" @click="emit('bulk')">Label {{ selected.length }} {{ selected.length === 1 ? "Row" : "Rows" }}</AppButton>
            <AppButton v-if="canAsk" size="sm" variant="outline" :disabled="selected.length > MAX_QUESTION_ROWS" data-testid="ask-rows-open" @click="emit('ask', selectedRows)">Ask About {{ selected.length }} {{ selected.length === 1 ? "Row" : "Rows" }}</AppButton>
            <span v-if="canAsk && selected.length > MAX_QUESTION_ROWS" class="t-text-muted" data-testid="ask-too-many">Ask about {{ MAX_QUESTION_ROWS }} rows or fewer.</span>
            <AppButton v-if="editable" size="sm" variant="outline" :disabled="splitting" data-testid="split-by-fund" @click="emit('split')">Split by Fund</AppButton>
            <AppButton size="sm" variant="ghost" @click="clearTicks">Clear Selection</AppButton>
          </template>
        </div>
        <div v-if="amountPicks.length" class="flex flex-wrap items-center gap-2 text-sm" data-testid="amount-picks">
          <span class="t-text-muted">Tick by amount:</span>
          <AppButton v-for="a in amountPicks" :key="a.cents" size="sm" :variant="picked(a.ids) ? 'default' : 'outline'" :aria-pressed="picked(a.ids)" class="tabular-nums" :data-amount="a.cents" @click="pickAmount(a.ids)">{{ money(Math.abs(a.cents) / 100) }} × {{ a.ids.length }}</AppButton>
        </div>
      </div>
    </template>

    <p v-for="y in otherYears" :key="y.year" class="text-sm t-text-muted" data-testid="only-other-year">
      {{ y.n }} more {{ y.n === 1 ? "row is" : "rows are" }} in {{ y.year }}.
      <AppButton variant="link" size="sm" class="h-auto p-0" @click="emit('year', y.year)">Show {{ y.year }}</AppButton>
    </p>

    <slot name="above" />

    <p v-if="filters.explain && visible.length" class="text-sm t-text-muted tabular-nums" data-testid="explain-text">{{ explainText }}</p>

    <div v-if="nothingToExplain" class="ios-card">
      <AppEmptyState icon="lucide:check" title="Nothing left to explain." size="sm" />
    </div>
    <div v-else-if="!visible.length" class="ios-card">
      <AppEmptyState icon="lucide:search" title="No rows match" description="Try another view or clear the filters." size="sm" />
    </div>
    <div v-else ref="list" class="ios-card" @keydown="onKeydown">
      <ul class="divide-y" data-testid="past-rows">
        <template v-for="r in shown" :key="r.id">
          <PastBooksRow
            v-bind="(rowProps(r) as any)"
            @open="emit('toggleOpen', r.id)"
            @toggle="(shift: boolean) => toggle(r.id, shift)"
            @confirm="emit('confirm', r)"
            @notes="emit('notes', r.id)"
            @ask="emit('ask', [r])"
          />
          <slot name="under" :row="r" />
        </template>
      </ul>
    </div>
    <div v-if="visible.length > shown.length" ref="more" class="flex justify-center">
      <AppButton variant="outline" size="sm" data-testid="show-more" @click="limit += 200">Show More · {{ visible.length - shown.length }} left</AppButton>
    </div>
  </div>
</template>
