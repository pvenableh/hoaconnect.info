<script setup lang="ts" generic="Row extends Record<string, any>">
/**
 * The one way to show rows of records.
 *
 * Fourteen pages hand-rolled their own `<table>` with their own header classes,
 * their own "no results" markup, their own idea of what a clickable row looks
 * like. This is a thin wrapper over the table primitives — not a data grid — so
 * it stays easy to read, but it fixes the parts that should never vary: header
 * treatment, empty state, sort affordance, and what happens when you click a row.
 *
 * Row click is the app's standard drill-in: it opens the record without leaving
 * the list. Pass `@row-click` and the row becomes a real button for keyboard and
 * screen-reader users too — a `<tr>` with a click handler is not reachable
 * otherwise, which is how most hand-rolled versions of this shipped.
 *
 * Below `sm` the table collapses to stacked cards, each cell labelled by its
 * column, because a horizontally-scrolling table on a phone is unreadable.
 *
 * Generic over the row type so `#cell-*` slots hand back the caller's own
 * record rather than a bag of `any` — without that, every `@click="edit(row)"`
 * against a typed handler needed a cast at the call site.
 */
export interface DataTableColumn<Row = Record<string, unknown>> {
  /** Key into the row, and the name of the `cell-<key>` slot. */
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  /** Enables the sort affordance on this column. */
  sortable?: boolean;
  /**
   * Hide below `sm` — for columns that are context rather than identity.
   * Superseded by the table's `phone` contract (W5.3); still read until wave 6.
   */
  hideOnMobile?: boolean;
  /** Extra classes for the cell. */
  class?: string;
  /** Pull the value out of a row. Defaults to `row[key]`. */
  value?: (row: Row) => unknown;
}

/** The column a table is sorted by. `v-model:sort`; null = the rows' own order. */
export interface DataTableSort {
  key: string;
  dir: "asc" | "desc";
}

import { groupRows } from "#core/app/composables/useResource";
import {
  phoneRowsShown,
  resolvePhone,
  resolveStack,
  type DataTablePhone,
  type DataTableStack,
} from "./data-table-stack";

const props = withDefaults(
  defineProps<{
    columns: DataTableColumn<Row>[];
    rows: Row[];
    /** Unique key per row. A field name, or a function. */
    rowKey?: string | ((row: Row) => string | number);
    loading?: boolean;
    /** Number of skeleton rows while loading. */
    loadingRows?: number;
    emptyTitle?: string;
    emptyDescription?: string;
    emptyIcon?: string;
    /** True when a filter/search is active, so the empty state says so. */
    filtered?: boolean;
    /** Keeps the header visible while the body scrolls. */
    stickyHeader?: boolean;
    /** Per-row classes, for tables where a row's state tints the whole row. */
    rowClass?: (row: Row) => string | undefined;
    /**
     * Group the rows under sticky headers: a row's group key. Rows keep the
     * order they came in within a group (sorting a column sorts inside each).
     */
    group?: (row: Row) => string | null | undefined;
    /**
     * The groups in the order they show, with their labels. A group with no
     * rows is left out; a row whose key is not listed follows, under its key.
     */
    groups?: { key: string; label: string }[];
    /**
     * Two lines per record instead of one cell per column: the primary column
     * (and an optional end column, a status) on top, the meta columns beneath,
     * inline. The same on a phone and a desktop, so a record with a long "who"
     * wraps inside its own row instead of squeezing a column. The header becomes
     * a Sort strip for the sortable columns.
     */
    stack?: DataTableStack;
    /**
     * Phone selection mode (W5.1): true or false says the row is picked or
     * not, and the row becomes a toggle (aria-pressed) with a check mark;
     * undefined (the default) is the plain row. The desk's checkbox column is
     * a cell slot and does not use this.
     */
    rowSelected?: (row: Row) => boolean | undefined;
    /**
     * The phone row (W5.3, docs/plan-ux-rollout.md 2.9 "Tables"): below 640 px
     * each record is `primary` and `trailing` on line one, `status` and at most
     * two `meta` facts on line two; every other column lives in the record.
     * Cells use the same `#cell-<key>` slots. The desk is unchanged. Wins over
     * `stack` and `hideOnMobile` on a phone.
     */
    phone?: DataTablePhone;
    /** Phones only: draw this many rows, then "Show more" adds as many again. */
    phonePageSize?: number;
  }>(),
  {
    rowKey: "id",
    loadingRows: 5,
    emptyTitle: "Nothing here yet",
    emptyIcon: "lucide:inbox",
    loading: false,
    filtered: false,
    stickyHeader: false,
  },
);

const emit = defineEmits<{ "row-click": [row: Row] }>();

// Controlled when the parent binds `v-model:sort` (a phone's Filter sheet sorts
// the same table), local otherwise.
const sort = defineModel<DataTableSort | null>("sort", { default: null });
const sortKey = computed(() => sort.value?.key ?? null);
const sortDir = computed(() => sort.value?.dir ?? "asc");

// Sorting reorders the DOM, which the browser cannot transition on its own — so
// rows would silently swap places and the reader would have to re-read the list
// to find the one they were looking at. FLIP animates each row from where it was
// to where it now is, so you can follow your row to its new position.
const tableEl = ref<HTMLElement | null>(null);
const flip = useFlipList(tableEl, { itemSelector: "tbody [data-flip-id]" });

async function toggleSort(col: DataTableColumn<Row>) {
  if (!col.sortable) return;
  flip.capture();
  sort.value =
    sortKey.value === col.key
      ? { key: col.key, dir: sortDir.value === "asc" ? "desc" : "asc" }
      : { key: col.key, dir: "asc" };
  await flip.play();
}

const cellValue = (row: Row, col: DataTableColumn<Row>) =>
  col.value ? col.value(row) : row[col.key];

const sortedRows = computed(() => {
  if (!sortKey.value) return props.rows;
  const col = props.columns.find((c) => c.key === sortKey.value);
  if (!col) return props.rows;
  const dir = sortDir.value === "asc" ? 1 : -1;
  // Copy before sorting: mutating the caller's array in place would reorder
  // their source data as a side effect of clicking a header.
  return [...props.rows].sort((a, b) => {
    const av = cellValue(a, col);
    const bv = cellValue(b, col);
    if (av == null && bv == null) return 0;
    if (av == null) return 1; // Blanks sort last in both directions.
    if (bv == null) return -1;
    if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
    return String(av).localeCompare(String(bv), undefined, { numeric: true }) * dir;
  });
});

const keyFor = (row: Row, i: number) => {
  if (typeof props.rowKey === "function") return props.rowKey(row);
  return row[props.rowKey] ?? i;
};

// What the body draws, in order: plain rows, or — with `group` — a header row
// before each group's rows. One list, so the row markup is written once.
type Entry =
  | { type: "group"; id: string; label: string; count: number }
  | { type: "row"; id: string | number; row: Row };

const entries = computed<Entry[]>(() => {
  const rows = sortedRows.value;
  const group = props.group;
  if (!group) return rows.map((row, i) => ({ type: "row", id: keyFor(row, i), row }));
  return groupRows(rows, group, props.groups).flatMap((g) => [
    { type: "group" as const, id: `group:${g.key}`, label: g.label, count: g.rows.length },
    ...g.rows.map((row, i) => ({ type: "row" as const, id: keyFor(row, i), row })),
  ]);
});

// null when there is no stack, or it names no real primary column.
const stacked = computed(() => resolveStack(props.columns, props.stack));
const phoneView = computed(() => resolvePhone(props.columns, props.phone));
if (import.meta.dev) {
  watch(
    () => phoneView.value?.dropped.join(","),
    (d) => d && console.warn(`[AppDataTable] phone.meta keeps at most 2 real columns; dropped: ${d}`),
    { immediate: true },
  );
}

// "Show more" replaces pagination on a phone. The desk draws every row.
const { isCompact } = useWidthClass();
const phonePages = ref(1);
watch(
  () => props.rows,
  () => (phonePages.value = 1),
);
const rowCount = computed(() => entries.value.filter((e) => e.type === "row").length);
const shownRows = computed(() =>
  isCompact.value ? phoneRowsShown(rowCount.value, props.phonePageSize, phonePages.value) : null,
);
const drawnEntries = computed(() => {
  const shown = shownRows.value?.shown;
  if (shown === undefined || shown >= rowCount.value) return entries.value;
  // Group headers do not count against the page; a header left with no rows goes.
  let rows = 0;
  const kept = entries.value.filter((e) => e.type === "group" || ++rows <= shown);
  return kept.filter((e, i) => e.type === "row" || kept[i + 1]?.type === "row");
});
const moreCount = computed(() => shownRows.value?.more ?? 0);
const sortable = computed(() => props.columns.filter((c) => c.sortable));
const sortIcon = (col: DataTableColumn<Row>) =>
  sortKey.value === col.key ? (sortDir.value === "asc" ? "lucide:arrow-up" : "lucide:arrow-down") : "lucide:chevrons-up-down";
const ariaSort = (col: DataTableColumn<Row>) =>
  sortKey.value === col.key ? (sortDir.value === "asc" ? "ascending" : "descending") : "none";

const clickable = computed(() => !!getCurrentInstance()?.vnode.props?.onRowClick);

const alignClass = (col: DataTableColumn<Row>) =>
  col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left";
</script>

<template>
  <div class="data-table">
    <div v-if="$slots.toolbar" class="data-table__toolbar">
      <slot name="toolbar" />
    </div>

    <div
      ref="tableEl"
      class="data-table__scroll"
      :class="{
        'data-table__scroll--sticky': stickyHeader,
        'data-table__scroll--grouped': !!group,
        'data-table__scroll--stacked': !!stacked,
        'data-table__scroll--phone': !!phoneView,
      }"
    >
      <Table class="data-table__table">
        <TableHeader v-if="!stacked || sortable.length">
          <!-- Stacked: one strip of sort buttons, since there are no columns to put them on. -->
          <TableRow v-if="stacked">
            <TableHead class="data-table__stack-head">
              <div class="data-table__stack-sort">
                <span class="type-micro">Sort</span>
                <button
                  v-for="col in sortable"
                  :key="col.key"
                  type="button"
                  class="data-table__sort type-micro inline-flex min-h-[24px] items-center"
                  :aria-sort="ariaSort(col)"
                  @click="toggleSort(col)"
                >
                  {{ col.label }}
                  <Icon :name="sortIcon(col)" class="size-3" :class="{ 'opacity-40': sortKey !== col.key }" />
                </button>
              </div>
            </TableHead>
          </TableRow>
          <TableRow v-else>
            <TableHead
              v-for="col in columns"
              :key="col.key"
              :class="[alignClass(col), col.hideOnMobile ? 'data-table__col--desktop' : '']"
            >
              <button
                v-if="col.sortable"
                type="button"
                class="data-table__sort type-micro inline-flex min-h-[24px] items-center"
                :aria-sort="ariaSort(col)"
                @click="toggleSort(col)"
              >
                {{ col.label }}
                <Icon :name="sortIcon(col)" class="size-3" :class="{ 'opacity-40': sortKey !== col.key }" />
              </button>
              <span v-else class="type-micro">{{ col.label }}</span>
            </TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          <!-- Loading: skeleton rows keep the table's shape so the page does
               not jump when the data lands. -->
          <TableRow v-for="n in loading ? loadingRows : 0" :key="`sk-${n}`">
            <TableCell v-if="stacked" class="data-table__stack-cell">
              <span class="river-skeleton data-table__skeleton" />
              <span class="river-skeleton data-table__skeleton data-table__skeleton--short" />
            </TableCell>
            <template v-else>
              <TableCell v-for="col in columns" :key="col.key" :class="col.hideOnMobile ? 'data-table__col--desktop' : ''">
                <span class="river-skeleton data-table__skeleton" />
              </TableCell>
            </template>
          </TableRow>

          <template v-for="entry in loading ? [] : drawnEntries" :key="entry.id">
            <TableRow v-if="entry.type === 'group'" class="data-table__group-row hover:bg-transparent">
              <TableHead :colspan="stacked ? 1 : columns.length" scope="rowgroup" class="data-table__group">
                <div class="data-table__group-inner">
                  <span class="type-micro">{{ entry.label }}</span>
                  <span class="type-meta tabular-nums">{{ entry.count }}</span>
                </div>
              </TableHead>
            </TableRow>
            <!-- Enter / Space open the row only when the ROW has focus: a key
                 pressed on a control inside it (a row's ⋯ menu) is that
                 control's, and must not bubble up and open the row too. -->
            <TableRow
              v-else
              :data-flip-id="entry.id"
              class="data-table__row stagger-item"
              :class="[{ 'data-table__row--clickable': clickable }, rowClass?.(entry.row)]"
              :tabindex="clickable ? 0 : undefined"
              :role="clickable ? 'button' : undefined"
              :aria-pressed="clickable ? rowSelected?.(entry.row) : undefined"
              :data-picked="rowSelected?.(entry.row) === undefined ? undefined : String(rowSelected(entry.row))"
              @click="clickable && emit('row-click', entry.row)"
              @keydown.enter.self="clickable && emit('row-click', entry.row)"
              @keydown.space.self.prevent="clickable && emit('row-click', entry.row)"
            >
              <TableCell v-if="rowSelected?.(entry.row) !== undefined" class="data-table__pick" data-label="" aria-hidden="true">
                <Icon :name="rowSelected?.(entry.row) ? 'lucide:circle-check' : 'lucide:circle'" class="size-5" />
              </TableCell>
              <TableCell v-if="stacked" class="data-table__stack-cell">
                <div class="data-table__stack-top">
                  <div class="data-table__stack-primary">
                    <slot :name="`cell-${stacked.primary.key}`" :row="entry.row" :value="cellValue(entry.row, stacked.primary)">
                      {{ cellValue(entry.row, stacked.primary) }}
                    </slot>
                  </div>
                  <div v-if="stacked.end" class="data-table__stack-end">
                    <slot :name="`cell-${stacked.end.key}`" :row="entry.row" :value="cellValue(entry.row, stacked.end)">
                      {{ cellValue(entry.row, stacked.end) }}
                    </slot>
                  </div>
                </div>
                <div v-if="stacked.meta.length" class="data-table__stack-meta text-sm">
                  <span v-for="col in stacked.meta" :key="col.key" class="data-table__stack-item">
                    <span v-if="!stacked.bare.has(col.key)" class="type-micro">{{ col.label }}</span>
                    <slot :name="`cell-${col.key}`" :row="entry.row" :value="cellValue(entry.row, col)">
                      {{ cellValue(entry.row, col) }}
                    </slot>
                  </span>
                </div>
              </TableCell>
              <template v-else>
                <TableCell
                  v-for="col in columns"
                  :key="col.key"
                  :class="[alignClass(col), col.class, col.hideOnMobile ? 'data-table__col--desktop' : '']"
                  :data-label="col.label"
                >
                  <slot :name="`cell-${col.key}`" :row="entry.row" :value="cellValue(entry.row, col)">
                    {{ cellValue(entry.row, col) }}
                  </slot>
                </TableCell>
              </template>
              <TableCell v-if="phoneView" class="data-table__phone-cell" data-label="">
                <div class="data-table__phone-top">
                  <div class="data-table__phone-primary">
                    <slot :name="`cell-${phoneView.primary.key}`" :row="entry.row" :value="cellValue(entry.row, phoneView.primary)">
                      {{ cellValue(entry.row, phoneView.primary) }}
                    </slot>
                  </div>
                  <div v-if="phoneView.trailing" class="data-table__phone-trailing tabular-nums">
                    <slot :name="`cell-${phoneView.trailing.key}`" :row="entry.row" :value="cellValue(entry.row, phoneView.trailing)">
                      {{ cellValue(entry.row, phoneView.trailing) }}
                    </slot>
                  </div>
                </div>
                <div v-if="phoneView.status || phoneView.meta.length" class="data-table__phone-meta type-meta">
                  <span v-if="phoneView.status" class="data-table__phone-fact">
                    <slot :name="`cell-${phoneView.status.key}`" :row="entry.row" :value="cellValue(entry.row, phoneView.status)">
                      {{ cellValue(entry.row, phoneView.status) }}
                    </slot>
                  </span>
                  <span v-for="col in phoneView.meta" :key="col.key" class="data-table__phone-fact">
                    <slot :name="`cell-${col.key}`" :row="entry.row" :value="cellValue(entry.row, col)">
                      {{ cellValue(entry.row, col) }}
                    </slot>
                  </span>
                </div>
              </TableCell>
            </TableRow>
          </template>
        </TableBody>
      </Table>
    </div>

    <div v-if="!loading && moreCount > 0" class="data-table__more">
      <AppButton type="button" variant="ghost" class="w-full" data-testid="data-table-show-more" @click="phonePages++">
        Show {{ moreCount }} more
      </AppButton>
    </div>

    <div v-if="!loading && !rows.length" class="data-table__empty">
      <slot name="empty">
        <AppEmptyState
          :title="filtered ? 'No matches' : emptyTitle"
          :description="filtered ? 'Try a different search or filter.' : emptyDescription"
          :icon="emptyIcon"
          :variant="filtered ? 'search' : 'empty'"
          compact
        />
      </slot>
    </div>
  </div>
</template>

<style scoped>
/* Every `:deep()` rule below is anchored on `.data-table__scroll`, a plain div
   in this template, and NOT on `.data-table__table`. The table class lands on
   the inner `<table>` of the Table primitive, which is not that component's
   root element and therefore never receives this file's scope attribute — so
   rules written against it compiled to a selector that matched nothing. The
   mobile card collapse, the sticky header and the muted header colour were all
   silently dead until a phone-width pass showed a full table still sitting
   there. Found by looking at computed styles in the browser, not by reading. */
.data-table__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.data-table__scroll {
  overflow-x: auto;
}
.data-table__scroll--sticky :deep(thead) {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--theme-card-bg);
}
.data-table__scroll :deep(th) {
  color: var(--theme-text-muted);
}
/* The header row is not a row you can act on: no hover fill. The Table
   primitive gives every <tr> `hover:bg-muted/50`, and inside the padded
   `ios-card px-2` wrappers that strip stopped short of the card's rounded
   edges, so the header looked like a misfit band. */
.data-table__scroll :deep(thead tr:hover) {
  background-color: transparent;
}
/* Grouped rows: the header of each group sticks under the chrome (the top bar
   and the section capsule, `--app-chrome-h` in theme-app.css) while its
   rows scroll past. A sticky cell sticks to its nearest scrolling ancestor,
   and both this wrapper and the Table primitive's own `overflow-auto` are one,
   so a grouped table lets the window scroll instead (the table is as wide as
   its card, and cells wrap). */
.data-table__scroll--grouped,
.data-table__scroll--grouped :deep([data-slot="table-container"]) {
  overflow: visible;
}
.data-table__scroll :deep(th.data-table__group) {
  position: sticky;
  top: var(--app-chrome-h, 4rem);
  z-index: 1;
  height: auto;
  padding: 0.5rem 0.5rem 0.375rem;
  background: var(--theme-card-bg);
  border-bottom: 1px solid var(--theme-border-light);
  color: var(--theme-text-secondary);
}
.data-table__group-inner {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}
.data-table__group-inner .type-meta {
  color: var(--theme-text-muted);
}
.data-table__sort {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: inherit;
  cursor: pointer;
}
.data-table__sort:hover {
  color: var(--theme-text-primary);
}
.data-table__skeleton {
  display: block;
  height: 1rem;
  width: 70%;
  border-radius: 999px;
}
.data-table__skeleton--short {
  width: 40%;
  margin-top: 0.375rem;
}
.data-table__row--clickable {
  cursor: pointer;
}
/* Stacked rows: the record is two lines in one cell. */
.data-table__stack-cell {
  padding: 0.625rem 0.5rem;
  white-space: normal;
}
.data-table__stack-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}
.data-table__stack-primary {
  min-width: 0;
}
.data-table__stack-end {
  flex-shrink: 0;
}
.data-table__stack-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 1rem;
  margin-top: 0.25rem;
}
.data-table__stack-item {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--theme-text-muted);
}
.data-table__scroll :deep(th.data-table__stack-head) {
  height: auto;
  padding: 0.5rem;
}
.data-table__stack-sort {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.875rem;
}
.data-table__empty {
  border-top: 1px solid var(--theme-border-light);
}

/* Phones: stack each row into a labelled card. A table that scrolls sideways
   hides the columns that matter and is miserable to read one-handed. */
@media (max-width: 639px) {
  .data-table__col--desktop {
    display: none;
  }
  .data-table__scroll :deep(thead) {
    display: none;
  }
  /* Stacked keeps its Sort strip on a phone: there is no column header to lose. */
  .data-table__scroll--stacked :deep(thead),
  .data-table__scroll--stacked :deep(thead tr),
  .data-table__scroll--stacked :deep(th.data-table__stack-head) {
    display: block;
  }
  /* Grouped, the header rows and the card rows share one block list, so a
     sticky header has the whole list to stick within. */
  .data-table__scroll--grouped :deep(table),
  .data-table__scroll--grouped :deep(tbody) {
    display: block;
  }
  .data-table__scroll :deep(tbody tr.data-table__group-row) {
    display: contents;
  }
  .data-table__scroll :deep(th.data-table__group) {
    display: block;
  }
  .data-table__scroll :deep(tbody tr) {
    display: block;
    border-bottom: 1px solid var(--theme-border-light);
    padding: 0.5rem 0;
  }
  .data-table__scroll :deep(tbody td) {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    align-items: baseline;
    text-align: right;
    border: 0;
    padding-block: 0.25rem;
  }
  /* A column with no label has nothing to announce, so it skips the label rail
     and takes the full width instead of sitting in a lopsided two-up. */
  .data-table__scroll :deep(tbody td[data-label=""]) {
    justify-content: flex-end;
  }
  .data-table__scroll :deep(tbody td:not([data-label=""]))::before {
    content: attr(data-label);
    font-size: 0.675rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--theme-text-muted);
    text-align: left;
    flex-shrink: 0;
  }
  /* After the cell rule above: `.data-table__col--desktop` alone loses to
     `.data-table__scroll td { display: flex }` on specificity, so a hideOnMobile
     column still showed on a phone as one more labelled line per row. */
  .data-table__scroll :deep(.data-table__col--desktop) {
    display: none;
  }
  /* A stacked cell is already two lines: it is not a label-and-value row. */
  .data-table__scroll :deep(tbody td.data-table__stack-cell) {
    display: block;
    text-align: left;
    padding: 0.625rem 0.5rem;
  }
  .data-table__scroll :deep(tbody td.data-table__stack-cell)::before {
    content: none;
  }
  .data-table__scroll--stacked :deep(tbody tr) {
    padding: 0;
  }
  /* Selection mode: the check sits at the row's top right; the row's other
     lines keep their width. No press menu on a held row. */
  .data-table__scroll :deep(tbody tr[data-picked]) {
    position: relative;
    padding-right: 2.5rem;
    -webkit-touch-callout: none;
    user-select: none;
  }
  .data-table__scroll :deep(tbody td.data-table__pick) {
    position: absolute;
    top: 0.625rem;
    right: 0.5rem;
    padding: 0;
    color: var(--theme-text-muted);
  }
  .data-table__scroll :deep(tbody tr[data-picked="true"]) {
    background: color-mix(in srgb, var(--primary) 8%, transparent);
  }
  .data-table__scroll :deep(tbody tr[data-picked="true"] td.data-table__pick) {
    color: var(--primary);
  }
}
/* The phone row (W5.3): with `phone`, a record below 640 px is the phone
   cell alone; every column cell (and the stacked cell) gives way to it. */
@media (max-width: 639px) {
  .data-table__scroll--phone :deep(tbody td:not(.data-table__phone-cell):not(.data-table__pick)) {
    display: none;
  }
  .data-table__scroll--phone :deep(tbody td.data-table__phone-cell) {
    display: block;
    text-align: left;
    padding: 0.625rem 0.5rem;
  }
  .data-table__scroll--phone :deep(tbody td.data-table__phone-cell)::before {
    content: none;
  }
  .data-table__scroll--phone :deep(tbody tr) {
    padding: 0;
  }
  /* A stacked table's Sort strip goes too: the Filter sheet sorts on a phone. */
  .data-table__scroll--phone :deep(thead) {
    display: none !important;
  }
}
.data-table__phone-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}
.data-table__phone-primary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--theme-text-primary);
}
.data-table__phone-trailing {
  flex-shrink: 0;
  text-align: right;
  color: var(--theme-text-primary);
}
.data-table__phone-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0;
  margin-top: 0.25rem;
  color: var(--theme-text-muted);
}
.data-table__phone-fact + .data-table__phone-fact::before {
  content: "·";
  margin-inline: 0.375rem;
}
.data-table__more {
  border-top: 1px solid var(--theme-border-light);
  padding-top: 0.25rem;
}
@media (min-width: 640px) {
  .data-table__phone-cell {
    display: none;
  }
}
/* The check is a phone affordance: the desk has the checkbox column. */
@media (min-width: 640px) {
  .data-table__pick {
    display: none;
  }
}
</style>

<style>
/* Full-bleed rows in a padded card. Callers set the table in a card with
   `px-2` (on a wrapper, or on the table itself) to inset the text. That
   padding sat outside the rows, so a row's hover fill and the header band
   stopped 8px short of the card's rounded edges. From the table breakpoint up,
   the inset moves into the first and last cells instead: the text stays put,
   the fill runs edge to edge, and the card's overflow clips it to the corners.
   Unscoped because the padded element is often the caller's wrapper. */
@media (min-width: 640px) {
  .px-2:has(> .data-table),
  .data-table.px-2 {
    padding-inline: 0;
  }
  :is(.px-2 > .data-table, .data-table.px-2) .data-table__scroll tr > :first-child {
    padding-left: 1rem;
  }
  :is(.px-2 > .data-table, .data-table.px-2) .data-table__scroll tr > :last-child {
    padding-right: 1rem;
  }
}
</style>
