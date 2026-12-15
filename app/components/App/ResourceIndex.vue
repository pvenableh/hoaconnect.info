<script setup lang="ts" generic="Row extends Record<string, any>">
/**
 * AppResourceIndex — the index moment of plan §2.3, by construction
 * (docs/spec-resource-scaffold.md).
 *
 * One eye path on every resource page: the header (title, count, the one
 * primary "New …"), search, the one segmented status filter, the rows (a table
 * on desktop, labelled cards on phones — `AppDataTable` already does both), and
 * an empty state that offers the create action. Clicking a row opens the
 * resource's panel, so the list stays in view.
 *
 * The rows, the search, the filters, the selection and the open panel all live
 * in the `useResource` handle the page passes in. This component only draws
 * them, so a page cannot drift from the grammar without leaving the scaffold.
 *
 * Two placements:
 *   • With `title`, it renders `AppPageHeader` itself — a page that IS one
 *     resource's index.
 *   • Without, it is one view of a page that owns its header (a tab of a hub),
 *     and the count leads the toolbar instead.
 *
 * `group` and `groups` draw the rows in sections with sticky headers, for every
 * index that has them (docs/spec-resource-scaffold.md).
 *
 * Selection (docs/plan-ux-rollout.md W5.1): a `#bulk` slot or `bulkActions`
 * turns it on. The desk gets the leading checkbox column and the inline bulk
 * bar; a phone gets `Select` (the header ⋯, or a toolbar button without a
 * title) and a long press on a row, then row taps toggle and `AppSelectionBar`
 * carries the verbs above the tab bar until Done or Escape. `bulkActions` are
 * `SelectionAction`s (./selection.ts), drawn on both; an `outward` one (sends,
 * or touches money) is confirmed with the count first. The `#bulk` slot is
 * desk-only markup.
 *
 * Desk keys (W5.5, `LIST_KEYS` in core/shared/shortcuts.ts): j / k move
 * between rows (and re-point an open record), Enter opens the current row,
 * x selects it, / goes to the search, Escape closes the open record. Never
 * while typing in a field, never on a phone, never under a modal; listed in
 * the ⌘/ sheet while the index is on screen.
 *
 * `canCreate: false` hides every create control: a role never sees a control
 * it cannot use. Cell slots (`#cell-<key>`) pass straight to `AppDataTable`;
 * a control inside a cell must stop its click, or it also opens the row.
 */
import type { DataTableColumn, DataTableSort } from "./DataTable.vue";
import type { FilterChip } from "./FilterSheet.vue";
import type { DataTablePhone, DataTableStack } from "./data-table-stack";
import type { HeaderMoreItem } from "./header-types";
import { selectionConfirm, type SelectionAction } from "./selection";
import type { ResourceHandle } from "#core/app/composables/useResource";
import { useAppSlideOver } from "#core/app/composables/useAppSlideOverStack";
import { flipPayloadFrom } from "#core/app/composables/useFlipFromRow";
import { useSharedElement } from "#core/app/composables/useSharedElement";
import { useLongPress } from "#core/app/composables/useLongPress";
import { useConfirm } from "#core/app/composables/useConfirm";
import { useShortcuts } from "#core/app/composables/useShortcuts";
import { LIST_KEYS, stepRow } from "#core/shared/shortcuts";

const props = withDefaults(
  defineProps<{
    resource: ResourceHandle<Row>;
    columns: DataTableColumn<Row>[];
    /** "3 charges"; also the default search placeholder and empty title. */
    noun: { one: string; other: string };
    /** Renders AppPageHeader. Leave out when the page owns its header. */
    title?: string;
    description?: string;
    canCreate?: boolean;
    /** Title Case: "New Charge". */
    createLabel?: string;
    searchPlaceholder?: string;
    emptyTitle?: string;
    emptyDescription?: string;
    emptyIcon?: string;
    rowClass?: (row: Row) => string | undefined;
    /**
     * Group the rows under sticky headers (a row's group key), in the order and
     * with the labels `groups` gives. A grouped index is how a resource with a
     * natural set of sections reads: the register, by category.
     */
    group?: (row: Row) => string | null | undefined;
    groups?: { key: string; label: string }[];
    /**
     * Two lines per record (the primary column and a status on top, the other
     * columns beneath), the same on a phone and a desktop. For an index whose
     * rows carry something long: a list of holders, a sentence.
     */
    stack?: DataTableStack;
    /** The phone row (W5.3): passed to AppDataTable. Wins over `stack` on a phone. */
    phone?: DataTablePhone;
    /** Phones only: rows per "Show more". */
    phonePageSize?: number;
    /**
     * With no `#summary` slot, the strip shows one count per status (counting
     * up), and a tap filters the table as the segmented control does; a second
     * tap clears. `false` leaves the strip out.
     */
    summary?: boolean;
    /**
     * A chip's words for a set filter, by filter name (W5.2): `{ type: (v) =>
     * TYPE_LABEL[v] }`. Without one the chip reads "name: value".
     */
    filterLabels?: Record<string, (value: string) => string | undefined>;
    /** Verbs on the selection, for the phone's bar and the desk's bulk bar. */
    bulkActions?: SelectionAction[];
  }>(),
  { canCreate: false, emptyIcon: "lucide:inbox", summary: true },
);

const emit = defineEmits<{ create: []; open: [row: Row] }>();
const slots = useSlots();

// The handle is the page's store, and its view fields (search, status) are
// written from here by design: this is the control that edits them, not a
// child changing its owner's data behind its back. The alias says so.
const view = toRef(props, "resource");

// Open and return. The panel flies out of the clicked row (flipFrom, as the
// request and task lists do), and on close focus and the settle go back to that
// same row. `openedFrom` remembers which row opened the panel, so a panel opened
// by a deep link or by another row never settles the wrong one.
const rootEl = ref<HTMLElement | null>(null);
const shared = useSharedElement();
const slide = props.resource.panel ? useAppSlideOver(props.resource.panel) : null;
let lastRowEl: HTMLElement | null = null;
/** The desk keys' current row, by key (W5.5). */
let currentKey: string | null = null;
let openedFrom: { key: string; el: HTMLElement } | null = null;

function noteRow(ev: Event) {
  const el = (ev.target as Element | null)?.closest?.(".data-table__row");
  lastRowEl = (el as HTMLElement) ?? null;
  // The row a click or key landed on is the keys' current row (W5.5).
  if (lastRowEl?.dataset.flipId) currentKey = lastRowEl.dataset.flipId;
}

watch(
  () => props.resource.openId,
  async (now, prev) => {
    if (!prev || now || !openedFrom || openedFrom.key !== prev) return;
    const { el } = openedFrom;
    openedFrom = null;
    await nextTick();
    if (!el.isConnected) return;
    el.focus({ preventScroll: true });
    void shared.grow(el);
  },
);

// The summary's filter writes the same status field as the segmented control.
// `reset()` clears search and filters only, so clearing a summary tap also puts
// the status back on its first item, the one a fresh visit opens on.
const defaultStatus = computed(() => props.resource.statusItems[0]?.value as typeof view.value.status | undefined);
const statusNotDefault = computed(
  () => !!defaultStatus.value && view.value.status !== defaultStatus.value,
);
function setSummaryStatus(v: string | null) {
  view.value.status = v as typeof view.value.status;
}
function clearSummaryStatus() {
  props.resource.reset();
  if (defaultStatus.value) view.value.status = defaultStatus.value;
}

// The default summary: one tile per status once the rows are in.
const showCountStrip = computed(
  () => props.summary && props.resource.statusItems.length > 1 && !(props.resource.pending && !props.resource.total),
);
function tapCount(value: string) {
  if (view.value.status === value && value !== defaultStatus.value) clearSummaryStatus();
  else setSummaryStatus(value);
}

// On a phone the status control and the page's other filters fold behind one
// "Filters" button that says how many are set; the search stays in view (plan §3.4,
// rule 2: the first record is on the first screen). The app's one width decision
// says `wide` on the server and first client render, so hydration agrees.
const { isCompact: compact } = useWidthClass();
// On a phone they open in `AppFilterSheet` (W5.2), with the sort, and each one
// set shows as a chip that removes it.
const filtersOpen = ref(false);
const hasFilterControls = computed(() => props.resource.statusItems.length > 0 || !!slots.filters);
const filterChips = computed<FilterChip[]>(() => {
  const chips: FilterChip[] = [];
  if (statusNotDefault.value) {
    const s = props.resource.statusItems.find((i) => i.value === view.value.status);
    chips.push({ key: "__status", label: s?.label ?? String(view.value.status) });
  }
  for (const [name, value] of Object.entries(props.resource.filters)) {
    if (!isFilterSet(name)) continue;
    chips.push({ key: name, label: props.filterLabels?.[name]?.(value) ?? `${name}: ${value}` });
  }
  return chips;
});
// The handle knows a filter's initial value; a set filter is one off it.
const initialFilters = { ...props.resource.filters };
function isFilterSet(name: string) {
  return props.resource.filters[name] !== initialFilters[name];
}
function removeChip(key: string) {
  if (key === "__status") {
    if (defaultStatus.value) view.value.status = defaultStatus.value;
  } else props.resource.resetFilter(key);
}
// Clear leaves the search alone: it is not a filter in the sheet.
function clearFilters() {
  for (const name of Object.keys(props.resource.filters)) props.resource.resetFilter(name);
  if (defaultStatus.value) view.value.status = defaultStatus.value;
}

// Sort: the table's sort, shared with the sheet (one table, two controls).
const sort = ref<DataTableSort | null>(null);
const sortItems = computed(() => [
  { value: "none", label: "Default order" },
  ...props.columns
    .filter((c) => c.sortable)
    .flatMap((c) => [
      { value: `${c.key}:asc`, label: `${c.label}, ascending` },
      { value: `${c.key}:desc`, label: `${c.label}, descending` },
    ]),
]);
const sortValue = computed({
  get: () => (sort.value ? `${sort.value.key}:${sort.value.dir}` : "none"),
  set: (v: string) => {
    const [key, dir] = v.split(":");
    sort.value = key && key !== "none" ? { key, dir: dir === "desc" ? "desc" : "asc" } : null;
  },
});

const countLabel = computed(() => {
  // "0 charges" while the first load is in flight would be a false statement.
  if (props.resource.pending && !props.resource.total) return "Loading…";
  const n = props.resource.count;
  return `${n} ${n === 1 ? props.noun.one : props.noun.other}`;
});
const showCreate = computed(() => props.canCreate && !!props.createLabel);
const placeholder = computed(() => props.searchPlaceholder ?? `Search ${props.noun.other}`);
const emptyTitleText = computed(() => props.emptyTitle ?? `No ${props.noun.other} yet`);

// Bulk actions: a `#bulk` slot or `bulkActions` turns on selection. The desk's
// checkbox column hides on a phone, which selects through selection mode.
const SELECT_SLOT = "cell-__select";
const selectable = computed(() => !!slots.bulk || !!props.bulkActions?.length);
const tableColumns = computed<DataTableColumn<Row>[]>(() =>
  selectable.value
    ? [{ key: "__select", label: "", class: "w-10", hideOnMobile: true }, ...props.columns]
    : props.columns,
);

// Phone selection mode.
const selecting = ref(false);
// Focus follows for a keyboard: Select goes away as selection starts, so focus
// lands on the first row; leaving from the bar (Done) returns it to Select.
async function enterSelection(row?: Row) {
  selecting.value = true;
  if (row && !props.resource.isSelected(row)) props.resource.toggle(row);
  else if (!row) {
    await nextTick();
    rootEl.value?.querySelector<HTMLElement>(".data-table__row")?.focus();
  }
}
async function leaveSelection() {
  const fromBar = !!document.activeElement?.closest?.("[data-testid=selection-bar]");
  selecting.value = false;
  props.resource.clear();
  if (!fromBar) return;
  await nextTick();
  const back =
    rootEl.value?.querySelector<HTMLElement>("[data-testid=resource-select]") ??
    rootEl.value?.querySelector<HTMLElement>(".data-table__row");
  back?.focus();
}
watch(compact, (isPhone) => {
  if (!isPhone && selecting.value) selecting.value = false;
});
const headerMore = computed<HeaderMoreItem[] | undefined>(() =>
  compact.value && selectable.value && !selecting.value && props.resource.total
    ? [{ label: "Select", icon: "lucide:circle-check", testid: "resource-select", onSelect: () => void enterSelection() }]
    : undefined,
);
const rowByKey = (key: string | null | undefined) => (key ? props.resource.find(key) : null);
const press = useLongPress(
  (el) => {
    const row = rowByKey(el.getAttribute("data-flip-id"));
    if (row) void enterSelection(row);
  },
  {
    match: (t) => t.closest(".data-table__row[data-flip-id]"),
    enabled: () => compact.value && selectable.value && !selecting.value,
  },
);
const rowSelected = computed(() =>
  compact.value && selecting.value ? (row: Row) => props.resource.isSelected(row) : undefined,
);

// The desk's bulk bar runs the same verbs, with the same confirm.
const { confirm } = useConfirm();
const bulkSaving = useSaving();
async function deskAct(action: SelectionAction) {
  const n = props.resource.selected.length;
  if (!n || bulkSaving.active.value) return;
  const ask = selectionConfirm(action, n, props.noun);
  if (ask && !(await confirm(ask))) return;
  await bulkSaving.run(action.label, () => action.run());
}
const cellSlots = computed(() => Object.keys(slots).filter((n) => n.startsWith("cell-")));

// A row is clickable only when something opens: the resource's panel, or an
// `@open` listener (a page with no panel yet). Otherwise the rows stay plain.
const instance = getCurrentInstance();
const clickable = computed(
  () => !!props.resource.panel || !!instance?.vnode.props?.onOpen || (compact.value && selecting.value),
);
function onRowClick(row: Row) {
  if (rowSelected.value) {
    props.resource.toggle(row);
    return;
  }
  if (slide) {
    const key = props.resource.keyOf(row);
    const el = lastRowEl;
    if (el) {
      shared.capture(el);
      openedFrom = { key, el };
    }
    void slide.open(key, { flipFrom: flipPayloadFrom(el) });
  }
  emit("open", row);
}
// camelCase key: `v-on="{…}"` turns it into `onRowClick`, which is the prop
// AppDataTable looks for to make its rows buttons.
const rowListeners = computed(() => (clickable.value ? { rowClick: onRowClick } : {}));

// ── Desk keys (W5.5) ─────────────────────────────────────────────────────────
const searchEl = ref<HTMLElement | null>(null);
const listRows = () => [...(rootEl.value?.querySelectorAll<HTMLElement>(".data-table__row[data-flip-id]") ?? [])];
const modalOpen = () => !!document.querySelector('[aria-modal="true"], [role="alertdialog"]');
// On screen at the desk with nothing modal over it.
function listLive() {
  if (!import.meta.client || compact.value) return false;
  const el = rootEl.value;
  if (!el?.isConnected || el.offsetParent === null || modalOpen()) return false;
  // Two lists on a page: the one holding focus owns the keys.
  const owner = document.activeElement?.closest?.(".resource-index");
  return !owner || owner === el;
}
function currentRow(rows = listRows()): HTMLElement | null {
  const active = document.activeElement;
  const focused = rows.find((r) => r === active);
  if (focused) return focused;
  return currentKey ? (rows.find((r) => r.dataset.flipId === currentKey) ?? null) : null;
}
function moveRow(dir: 1 | -1) {
  const rows = listRows();
  const at = currentRow(rows);
  const el = rows[stepRow(at ? rows.indexOf(at) : -1, rows.length, dir)];
  if (!el) return;
  currentKey = el.dataset.flipId ?? null;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
  // A record open beside the list follows the row, as in Mail.
  if (props.resource.openId && clickable.value) el.click();
}
const rowFor = (el: HTMLElement | null) => (el ? props.resource.find(el.dataset.flipId) : null);
useShortcuts([
  { ...LIST_KEYS.next, when: listLive, run: () => moveRow(1) },
  { ...LIST_KEYS.prev, when: listLive, run: () => moveRow(-1) },
  {
    ...LIST_KEYS.open,
    when: () => listLive() && clickable.value,
    // A focused row opens itself on Enter; this is for the current row after
    // focus left it (nothing focused). Enter on any other control is its own.
    claim: () => {
      const active = document.activeElement;
      return (!active || active === document.body) && !!currentRow();
    },
    run: () => currentRow()?.click(),
  },
  {
    ...LIST_KEYS.select,
    when: () => listLive() && selectable.value,
    claim: () => !!currentRow(),
    run: () => {
      const row = rowFor(currentRow());
      if (row) props.resource.toggle(row);
    },
  },
  {
    ...LIST_KEYS.search,
    when: listLive,
    run: () => searchEl.value?.querySelector<HTMLInputElement>("input")?.focus(),
  },
  {
    ...LIST_KEYS.close,
    when: () => listLive() && !!props.resource.panel,
    claim: () => !!props.resource.openId,
    run: () => void props.resource.close(),
  },
]);

function rowClasses(row: Row) {
  const open = !!props.resource.openId && props.resource.keyOf(row) === props.resource.openId;
  return [props.rowClass?.(row), open ? "resource-index__row--open" : ""].filter(Boolean).join(" ") || undefined;
}
</script>

<template>
  <div ref="rootEl" class="resource-index">
    <AppPageHeader v-if="title" :title="title" :description="description" :more="headerMore">
      <template #meta>
        <span class="type-meta t-text-muted tabular-nums">{{ countLabel }}</span>
        <slot name="meta" />
      </template>
      <template v-if="showCreate || $slots.actions" #actions>
        <slot name="actions" />
        <AppButton v-if="showCreate" class="rounded-full" @click="emit('create')">
          <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
          {{ createLabel }}
        </AppButton>
      </template>
    </AppPageHeader>

    <!-- Summary strip: a page may draw a chart here whose taps filter the table
         (`select` gives the page the tapped row; `setStatus` writes the same field
         the segmented filter uses). Clear returns the view to its default. -->
    <div
      v-if="!$slots.summary && showCountStrip"
      class="resource-index__summary"
      role="group"
      :aria-label="`${noun.other} by status`"
      data-testid="resource-summary-counts"
    >
      <AppButton
        v-for="s in resource.statusItems"
        :key="s.value"
        variant="ghost"
        class="resource-index__count ios-card h-auto"
        :class="{ 'is-active': view.status === s.value }"
        :aria-pressed="view.status === s.value"
        @click="tapCount(s.value)"
      >
        <span class="text-xl font-semibold leading-tight tabular-nums"><AppCountUp :value="s.count" /></span>
        <span class="text-xs t-text-muted">{{ s.label }}</span>
      </AppButton>
      <AppButton v-if="statusNotDefault" variant="outline" size="sm" class="rounded-full" @click="clearSummaryStatus()">
        Clear filter
      </AppButton>
    </div>
    <div v-if="$slots.summary" class="resource-index__summary">
      <slot
        name="summary"
        :activeStatus="view.status"
        :setStatus="setSummaryStatus"
        :clear="clearSummaryStatus"
        :isFiltered="resource.isFiltered || statusNotDefault"
      />
    </div>

    <div class="resource-index__toolbar">
      <span v-if="!title" class="type-meta t-text-muted tabular-nums" aria-live="polite">{{ countLabel }}</span>
      <div ref="searchEl" class="resource-index__search">
        <Icon name="lucide:search" class="resource-index__search-icon" aria-hidden="true" />
        <AppInput
          :model-value="view.query"
          type="search"
          :placeholder="placeholder"
          :aria-label="placeholder"
          class="pl-8 rounded-full"
          @update:model-value="(v) => (view.query = String(v ?? ''))"
        />
      </div>
      <template v-if="!compact">
        <AppSegmentedControl
          v-if="resource.statusItems.length"
          :model-value="view.status"
          :items="resource.statusItems"
          size="sm"
          label="Status"
          @update:model-value="(v) => (view.status = v)"
        />
        <slot name="filters" />
      </template>
      <AppButton
        v-if="compact && !title && selectable && !selecting && resource.total"
        variant="outline"
        class="resource-index__filters-toggle"
        data-testid="resource-select"
        @click="void enterSelection()"
      >
        Select
      </AppButton>
      <AppFilterSheet
        v-if="compact && (hasFilterControls || sortItems.length > 1)"
        v-model:open="filtersOpen"
        v-model:sort="sortValue"
        :title="`Filter ${noun.other}`"
        :chips="filterChips"
        :sort-items="sortItems.length > 1 ? sortItems : []"
        @remove="removeChip"
        @clear="clearFilters"
      >
        <div v-if="resource.statusItems.length" class="flex flex-col gap-1.5">
          <span class="type-label t-text-muted">Status</span>
          <AppSegmentedControl
            :model-value="view.status"
            :items="resource.statusItems"
            size="sm"
            label="Status"
            @update:model-value="(v) => (view.status = v)"
          />
        </div>
        <slot name="filters" />
      </AppFilterSheet>
    </div>

    <div v-if="!compact && selectable && resource.selected.length" :ref="bulkSaving.root" class="resource-index__bulk">
      <span class="type-meta t-text tabular-nums">{{ resource.selected.length }} selected</span>
      <AppButton size="sm" variant="ghost" @click="resource.selectAll()">Select All</AppButton>
      <AppButton size="sm" variant="ghost" @click="resource.clear()">Clear</AppButton>
      <div class="resource-index__bulk-actions">
        <AppButton
          v-for="a in bulkActions ?? []"
          :key="a.label"
          size="sm"
          :variant="a.danger ? 'destructive' : 'outline'"
          :saving="bulkSaving.is(a.label)"
          :data-testid="a.testid"
          @click="deskAct(a)"
        >
          {{ a.label }}
        </AppButton>
        <slot name="bulk" :rows="resource.selectedRows" />
      </div>
    </div>

    <!-- Grouped, the card clips instead of hiding: `overflow: hidden` makes the card
         a scroll container, and a sticky header then sticks inside the card
         (where nothing scrolls) instead of to the window. -->
    <div
      class="ios-card px-2 pb-2"
      :class="group ? 'overflow-clip' : 'overflow-hidden'"
      @click.capture="(e: MouseEvent) => (press.onClickCapture(e), noteRow(e))"
      @keydown.capture="noteRow"
      @pointerdown="press.onPointerdown"
      @pointermove="press.onPointermove"
      @pointerup="press.onPointerup"
      @pointercancel="press.onPointercancel"
      @contextmenu="press.onContextmenu"
    >
      <AppDataTable
        :columns="tableColumns"
        :rows="resource.visible"
        :row-key="resource.keyOf"
        :loading="resource.pending && !resource.total"
        :row-class="rowClasses"
        :group="group"
        :groups="groups"
        :stack="stack"
        :phone="phone"
        :phone-page-size="phonePageSize"
        v-model:sort="sort"
        :row-selected="rowSelected"
        v-on="rowListeners"
      >
        <template v-if="selectable" #[SELECT_SLOT]="{ row }">
          <span class="inline-flex" @click.stop @keydown.stop>
            <Checkbox
              :model-value="resource.isSelected(row)"
              :aria-label="resource.isSelected(row) ? 'Deselect row' : 'Select row'"
              @update:model-value="resource.toggle(row)"
            />
          </span>
        </template>
        <template v-for="name in cellSlots" :key="name" #[name]="slotProps">
          <slot :name="name" v-bind="slotProps" />
        </template>
        <template #empty>
          <AppEmptyState
            v-if="resource.error"
            title="Could not load"
            :description="resource.error"
            icon="lucide:cloud-off"
            size="sm"
          >
            <template #actions>
              <AppButton variant="outline" size="sm" @click="resource.refresh()">Try Again</AppButton>
            </template>
          </AppEmptyState>
          <AppEmptyState
            v-else-if="!resource.total"
            :title="emptyTitleText"
            :description="emptyDescription"
            :icon="emptyIcon"
            size="sm"
          >
            <template v-if="showCreate" #actions>
              <AppButton class="rounded-full" @click="emit('create')">
                <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
                {{ createLabel }}
              </AppButton>
            </template>
          </AppEmptyState>
          <AppEmptyState
            v-else
            title="No matches"
            description="Try a different search or filter."
            variant="search"
            size="sm"
          >
            <template v-if="resource.isFiltered" #actions>
              <AppButton variant="outline" size="sm" @click="resource.reset()">Clear Search</AppButton>
            </template>
          </AppEmptyState>
        </template>
      </AppDataTable>
    </div>

    <AppSelectionBar
      v-if="compact && selecting"
      :count="resource.selected.length"
      :noun="noun"
      :actions="bulkActions ?? []"
      :more="
        resource.selected.length < resource.visible.length
          ? [{ label: 'Select All', icon: 'lucide:list-checks', onSelect: () => resource.selectAll() }]
          : [{ label: 'Deselect All', icon: 'lucide:list-x', onSelect: () => resource.clear() }]
      "
      @done="leaveSelection"
    />
    <!-- Room under the last row for the bar. -->
    <div v-if="compact && selecting" class="resource-index__bar-room" aria-hidden="true" />
  </div>
</template>

<style scoped>
.resource-index {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.resource-index__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}
.resource-index__count {
  display: flex;
  min-width: 6.5rem;
  min-height: 44px;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  padding: 0.5rem 0.875rem;
  text-align: left;
  border-radius: var(--radius-lg, 0.75rem);
}
.resource-index__count.is-active {
  outline: 2px solid var(--color-ring, currentColor);
  outline-offset: 1px;
}
.resource-index__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}
.resource-index__search {
  position: relative;
  flex: 1 1 14rem;
  max-width: 22rem;
}
.resource-index__filters-toggle {
  min-height: 44px;
}
/* On a phone the search and the Filters button share a row (the count leads it). */
@media (max-width: 639.98px) {
  .resource-index__search {
    flex: 1 1 8rem;
    max-width: none;
  }
}
.resource-index__search-icon {
  position: absolute;
  left: 0.75rem;
  top: 50%;
  transform: translateY(-50%);
  width: 0.875rem;
  height: 0.875rem;
  color: var(--theme-text-muted);
  pointer-events: none;
}
.resource-index__bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem 0.75rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--theme-bg-secondary) 80%, transparent);
}
.resource-index__bar-room {
  height: 4.5rem;
}
.resource-index__bulk-actions {
  display: flex;
  gap: 0.5rem;
  margin-left: auto;
}
/* The row whose panel is open, so the eye can find its place on the way back. */
.resource-index :deep(.resource-index__row--open) {
  background: color-mix(in srgb, var(--primary) 8%, transparent);
}
</style>
