<script setup lang="ts">
// The inside of LandingBuilderIconPicker: search, three suggestions, the grid.
// One Tab stop for the whole grid; arrows move through it, up from the top row
// returns to the search box, Enter in the search box takes the first match.
import { LANDING_ICON_GROUPS, iconSrc, searchIcons, suggestIcons, type LandingIcon } from "#core/shared/landing/icons";

const props = defineProps<{ modelValue?: string | null; text?: string }>();
const emit = defineEmits<{ (e: "pick", value: string): void }>();

const query = ref("");
const found = computed(() => searchIcons(query.value));
const searching = computed(() => query.value.trim() !== "");

type Section = { key: string; label: string; icons: LandingIcon[] };
const sections = computed<Section[]>(() => {
  if (searching.value) return found.value.length ? [{ key: "found", label: "Matches", icons: found.value }] : [];
  const suggested = suggestIcons(props.text ?? "");
  return [
    ...(suggested.length ? [{ key: "suggested", label: "Suggested", icons: suggested }] : []),
    ...LANDING_ICON_GROUPS.map((g) => ({ key: g.label, ...g })),
  ];
});

const current = computed(() => iconSrc(props.modelValue));
const isCurrent = (icon: LandingIcon) => current.value === `lucide:${icon.name}`;

const root = ref<HTMLElement | null>(null);
const cells = () => [...(root.value?.querySelectorAll<HTMLElement>("[data-icon-cell]") ?? [])];
const active = ref(0);
watch(sections, () => (active.value = 0));
// The running index of a cell across the sections.
const offset = (section: number) => sections.value.slice(0, section).reduce((n, s) => n + s.icons.length, 0);

function focusCell(index: number) {
  const el = cells()[index];
  if (!el) return;
  active.value = index;
  el.focus();
}

/** The nearest cell one row up or down, or -1 past the edge. Rows have gaps, so it goes by position. */
function rowTarget(from: number, dir: 1 | -1): number {
  const boxes = cells().map((c) => c.getBoundingClientRect());
  const here = boxes[from];
  if (!here) return -1;
  const beyond = boxes.map((b, n) => ({ n, dy: (b.top - here.top) * dir, dx: Math.abs(b.left - here.left) })).filter((b) => b.dy > 1);
  beyond.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
  return beyond[0]?.n ?? -1;
}

function onGridKey(e: KeyboardEvent) {
  const from = cells().indexOf(e.target as HTMLElement);
  if (from < 0 || e.altKey || e.metaKey || e.ctrlKey) return;
  const last = cells().length - 1;
  if (e.key === "ArrowRight") focusCell(Math.min(last, from + 1));
  else if (e.key === "ArrowLeft") focusCell(Math.max(0, from - 1));
  else if (e.key === "Home") focusCell(0);
  else if (e.key === "End") focusCell(last);
  else if (e.key === "ArrowDown") focusCell(rowTarget(from, 1));
  else if (e.key === "ArrowUp") {
    const to = rowTarget(from, -1);
    if (to >= 0) focusCell(to);
    else root.value?.querySelector<HTMLElement>("input")?.focus();
  } else return;
  e.preventDefault();
}

function takeFirst() {
  const first = searching.value ? found.value[0] : undefined;
  if (first) emit("pick", `lucide:${first.name}`);
}
</script>

<template>
  <div ref="root" class="flex min-h-0 flex-col gap-3">
    <div class="flex items-center gap-2">
      <AppInput
        v-model="query"
        type="search"
        class="flex-1 pointer-coarse:h-[44px]"
        placeholder="Search: pool, gate, dog…"
        aria-label="Search icons"
        autocomplete="off"
        @keydown.down.prevent="focusCell(0)"
        @keydown.enter.prevent="takeFirst"
      />
      <AppButton type="button" variant="outline" size="sm" class="shrink-0 pointer-coarse:h-[44px]" data-testid="no-icon" @click="emit('pick', '')">
        No icon
      </AppButton>
    </div>

    <p class="sr-only" role="status">{{ searching ? `${found.length} ${found.length === 1 ? "icon" : "icons"} found` : "" }}</p>
    <p v-if="searching && !found.length" class="py-6 text-center text-sm t-text-muted">Nothing for “{{ query.trim() }}”. Try a simpler word.</p>

    <div class="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-0.5" @keydown="onGridKey">
      <div v-for="(s, si) in sections" :key="s.key" role="group" :aria-label="s.label">
        <p class="mb-1 text-xs font-medium t-text-muted" aria-hidden="true">{{ s.label }}</p>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1 pointer-coarse:grid-cols-[repeat(auto-fill,minmax(44px,1fr))]">
          <!-- allow-raw-button: one cell of an icon grid -->
          <button
            v-for="(icon, n) in s.icons"
            :key="icon.name"
            type="button"
            data-icon-cell
            class="flex h-10 items-center justify-center rounded-lg border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-[44px]"
            :class="isCurrent(icon) ? 't-border-accent t-text-accent' : 'border-transparent t-text-secondary hover:t-bg-subtle'"
            :tabindex="offset(si) + n === active ? 0 : -1"
            :aria-label="icon.label"
            :aria-pressed="isCurrent(icon)"
            :title="icon.label"
            @focus="active = offset(si) + n"
            @click="emit('pick', `lucide:${icon.name}`)"
          >
            <Icon :name="iconSrc(icon.name)" class="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
