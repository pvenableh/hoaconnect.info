<script setup lang="ts" generic="T extends object">
// A list of things to arrange: each row has a grip, the host's fields and a
// menu with Move up, Move down and Remove. Alt + arrows moves the focused row.
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const props = defineProps<{
  /** One row, in the admin's words ("item", "question"). */
  noun: string;
  /** What to call a row for a screen reader: its own words. */
  nameOf?: (item: T) => string;
}>();
const model = defineModel<T[]>({ required: true });

// Items carry no id, and typing must not remount a row, so each object keeps a
// key of its own. The rows hold the live objects: fields edit them in place.
const keys = new WeakMap<object, string>();
let nextKey = 0;
function keyOf(item: T): string {
  const raw = toRaw(item) as object;
  if (!keys.has(raw)) keys.set(raw, `r${nextKey++}`);
  return keys.get(raw)!;
}
type Row = { key: string; item: T };
const rows = computed<Row[]>(() => model.value.map((item) => ({ key: keyOf(item), item })));
const label = (item: T, index: number) => props.nameOf?.(item).trim() || `${props.noun} ${index + 1}`;

const root = ref<HTMLElement | null>(null);
async function focusRow(index: number) {
  await nextTick();
  await nextTick(); // AppSortable mirrors the list a tick later
  root.value?.querySelectorAll<HTMLElement>("[data-row]")[index]?.querySelector<HTMLElement>("input, textarea")?.focus();
}
/** Put `items` in at `at` and go to the last of them. */
function insert(at: number, items: T[]) {
  model.value = [...model.value.slice(0, at), ...items, ...model.value.slice(at)];
  void focusRow(at + items.length - 1);
}
function remove(index: number) {
  model.value = model.value.filter((_, n) => n !== index);
  if (model.value.length) void focusRow(Math.max(0, index - 1));
  else void nextTick(() => root.value?.querySelector<HTMLElement>("[data-add-row]")?.focus());
}
defineExpose({ insert, remove, focusRow });
</script>

<template>
  <div ref="root" class="space-y-2">
    <AppSortable
      :model-value="rows"
      item-key="key"
      :label="noun"
      handle=".row-grip"
      orientation="vertical"
      :undo="false"
      :item-name="(r: Row) => label(r.item, rows.indexOf(r))"
      class="space-y-1.5"
      @update:model-value="(next: Row[]) => (model = next.map((r) => r.item))"
    >
      <template #item="{ element: row, index, count, moveTo }">
        <div class="flex items-start gap-1.5" data-row>
          <span
            class="row-grip flex h-9 w-5 shrink-0 cursor-grab touch-none items-center justify-center t-text-muted active:cursor-grabbing pointer-coarse:h-[44px] pointer-coarse:w-[44px]"
            title="Drag to reorder, or press Alt and an arrow key"
            aria-hidden="true"
          >
            <Icon name="lucide:grip-vertical" class="size-4" />
          </span>
          <slot :item="row.item" :index="index" />
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <AppButton type="button" variant="ghost" class="size-9 shrink-0 p-0 pointer-coarse:size-[44px]" :aria-label="`More for ${label(row.item, index)}`">
                <Icon name="lucide:ellipsis" class="size-4" />
              </AppButton>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              <slot name="menu" :item="row.item" :index="index" />
              <DropdownMenuItem :disabled="index === 0" @select="moveTo(index - 1)">Move up</DropdownMenuItem>
              <DropdownMenuItem :disabled="index === count - 1" @select="moveTo(index + 1)">Move down</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @select="remove(index)">Remove</DropdownMenuItem>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
    </AppSortable>
    <slot name="footer" />
  </div>
</template>
