<script setup lang="ts" generic="T extends ListItem">
// The items of a list: type, Enter for the next one, paste several lines for
// several items, drag (or Alt + arrows, or the row's menu) to reorder.
import { linesToItems, splitLead } from "#core/shared/landing/paste";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type ListItem = { icon?: string; title?: string; text: string; wide?: boolean };

const props = withDefaults(
  defineProps<{
    /** Show an icon button on each row (icon rows, cards, tiles). */
    icons?: boolean;
    /** A title field above the text (cards, tiles). */
    titles?: boolean;
    /** One item, in the admin's words. */
    noun?: string;
    placeholder?: string;
  }>(),
  { icons: false, titles: false, noun: "item", placeholder: "Type here, or paste a list" }
);
const model = defineModel<T[]>({ required: true });

// Items carry no id, and typing must not remount a row, so each object keeps a
// key of its own. The rows hold the live objects: fields edit them in place.
const keys = new WeakMap<object, string>();
let nextKey = 0;
function keyOf(item: T): string {
  const raw = toRaw(item) as object;
  if (!keys.has(raw)) keys.set(raw, `i${nextKey++}`);
  return keys.get(raw)!;
}
const rows = computed(() => model.value.map((item) => ({ key: keyOf(item), item })));
type Row = { key: string; item: T };

const showTitle = (item: T) => props.titles || !!item.title;
/** The field an item's first words go in. */
const lead = (item: T): "title" | "text" => (showTitle(item) ? "title" : "text");
const wordsOf = (item: T) => `${item.title ?? ""} ${item.text}`.trim();
const nameOf = (item: T) => wordsOf(item) || `this ${props.noun}`;

function make(line = ""): T {
  const split = props.titles ? splitLead(line) : null;
  const words = split ?? (props.titles ? { title: line, text: "" } : { title: "", text: line });
  return { icon: "", wide: false, ...words } as unknown as T;
}

const root = ref<HTMLElement | null>(null);
async function focusRow(index: number) {
  await nextTick();
  await nextTick(); // AppSortable mirrors the list a tick later
  root.value?.querySelectorAll<HTMLElement>("[data-item-row]")[index]?.querySelector<HTMLElement>("input")?.focus();
}

function insert(at: number, items: T[]) {
  model.value = [...model.value.slice(0, at), ...items, ...model.value.slice(at)];
  void focusRow(at + items.length - 1);
}
const add = () => insert(model.value.length, [make()]);

function remove(index: number) {
  model.value = model.value.filter((_, n) => n !== index);
  if (model.value.length) void focusRow(Math.max(0, index - 1));
  else void nextTick(() => root.value?.querySelector<HTMLElement>("[data-add-item]")?.focus());
}

function onEnter(e: KeyboardEvent, index: number) {
  if (e.isComposing) return;
  e.preventDefault();
  insert(index + 1, [make()]);
}
function onBackspace(e: KeyboardEvent, index: number) {
  if (wordsOf(model.value[index]!) || e.repeat) return;
  e.preventDefault();
  remove(index);
}

/** Several lines become several items; one line pastes as it always does. */
function onPaste(e: ClipboardEvent, index: number) {
  const pasted = e.clipboardData?.getData("text/plain") ?? "";
  const lines = linesToItems(pasted);
  if (lines.length < 2) return;
  e.preventDefault();
  const item = model.value[index]!;
  const made = lines.map(make);
  if (wordsOf(item)) return insert(index + 1, made);
  // An empty row takes the first line and keeps its icon.
  const first = { ...item, title: made[0]!.title, text: made[0]!.text };
  model.value = [...model.value.slice(0, index), first, ...made.slice(1), ...model.value.slice(index + 1)];
  void focusRow(index + made.length - 1);
}
</script>

<template>
  <div ref="root" class="space-y-2">
    <AppSortable
      :model-value="rows"
      item-key="key"
      :label="noun"
      handle=".item-grip"
      orientation="vertical"
      :undo="false"
      :item-name="(r: Row) => nameOf(r.item)"
      class="space-y-1.5"
      @update:model-value="(next: Row[]) => (model = next.map((r) => r.item))"
    >
      <template #item="{ element: row, index, count, moveTo }">
        <div class="flex items-start gap-1.5" data-item-row>
          <span
            class="item-grip flex h-9 w-5 shrink-0 cursor-grab touch-none items-center justify-center t-text-muted active:cursor-grabbing pointer-coarse:h-[44px] pointer-coarse:w-[44px]"
            title="Drag to reorder, or press Alt and an arrow key"
            aria-hidden="true"
          >
            <Icon name="lucide:grip-vertical" class="size-4" />
          </span>
          <LandingBuilderIconPicker v-if="icons" v-model="row.item.icon" :text="wordsOf(row.item)" :label="`Icon for ${nameOf(row.item)}`" />
          <div class="min-w-0 flex-1 space-y-1">
            <AppInput
              v-if="showTitle(row.item)"
              v-model="row.item.title"
              class="pointer-coarse:h-[44px]"
              :placeholder="placeholder"
              :aria-label="`Title of ${noun} ${index + 1}`"
              @keydown.enter="onEnter($event, index)"
              @keydown.backspace="onBackspace($event, index)"
              @paste="onPaste($event, index)"
            />
            <AppInput
              v-model="row.item.text"
              class="pointer-coarse:h-[44px]"
              :placeholder="lead(row.item) === 'title' ? 'A few more words (optional)' : placeholder"
              :aria-label="lead(row.item) === 'title' ? `Description of ${noun} ${index + 1}` : `${noun} ${index + 1}`"
              @keydown.enter="onEnter($event, index)"
              @keydown.backspace="onBackspace($event, index)"
              @paste="onPaste($event, index)"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <AppButton type="button" variant="ghost" class="size-9 shrink-0 p-0 pointer-coarse:size-[44px]" :aria-label="`More for ${nameOf(row.item)}`">
                <Icon name="lucide:ellipsis" class="size-4" />
              </AppButton>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              <DropdownMenuItem :disabled="index === 0" @select="moveTo(index - 1)">Move up</DropdownMenuItem>
              <DropdownMenuItem :disabled="index === count - 1" @select="moveTo(index + 1)">Move down</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @select="remove(index)">Remove</DropdownMenuItem>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
    </AppSortable>
    <AppButton type="button" variant="outline" size="sm" class="pointer-coarse:h-[44px]" data-add-item @click="add">
      <Icon name="lucide:plus" class="mr-1.5 size-4" /> Add {{ noun }}
    </AppButton>
  </div>
</template>
