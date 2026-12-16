<script setup lang="ts">
// The items of a list: type, Enter for the next one, paste several lines for
// several items, drag (or Alt + arrows, or the row's menu) to reorder.
import { linesToItems, splitLead } from "#core/shared/landing/paste";
import { iconFor } from "#core/shared/landing/icons";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { LandingFeature } from "#core/shared/utils/landing";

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
const model = defineModel<LandingFeature[]>({ required: true });

const showTitle = (item: LandingFeature) => props.titles || !!item.title;
const wordsOf = (item: LandingFeature) => `${item.title ?? ""} ${item.text}`.trim();
const nameOf = (item: LandingFeature) => wordsOf(item) || `this ${props.noun}`;

function make(line = ""): LandingFeature {
  const words = props.titles ? (splitLead(line) ?? { title: line, text: "" }) : { title: "", text: line };
  return { icon: props.icons ? iconFor(line) : "", wide: false, ...words };
}

// Words typed into an empty row get their icon when the admin leaves it, as a
// pasted line does. A row that already had words, or whose icon was chosen
// (even "No icon"), is left alone.
const fresh = new WeakSet<object>();
function onRowFocus(item: LandingFeature) {
  if (props.icons && !item.icon && !wordsOf(item)) fresh.add(toRaw(item));
}
const onIconChosen = (item: LandingFeature) => void fresh.delete(toRaw(item));
function onRowLeave(item: LandingFeature) {
  if (item.icon || !wordsOf(item) || !fresh.has(toRaw(item))) return;
  const icon = iconFor(wordsOf(item));
  if (icon) item.icon = icon;
}

type RowsApi = { insert: (at: number, items: LandingFeature[]) => void; remove: (index: number) => void; focusRow: (index: number) => Promise<void> };
const rows = ref<RowsApi | null>(null);

function onEnter(e: KeyboardEvent, index: number) {
  if (e.isComposing) return;
  e.preventDefault();
  rows.value?.insert(index + 1, [make()]);
}
function onBackspace(e: KeyboardEvent, index: number) {
  if (wordsOf(model.value[index]!) || e.repeat) return;
  e.preventDefault();
  rows.value?.remove(index);
}

/** Several lines become several items; one line pastes as it always does. */
function onPaste(e: ClipboardEvent, index: number) {
  const lines = linesToItems(e.clipboardData?.getData("text/plain") ?? "");
  if (lines.length < 2) return;
  e.preventDefault();
  const item = model.value[index]!;
  const made = lines.map(make);
  if (wordsOf(item)) return rows.value?.insert(index + 1, made);
  // An empty row takes the first line and keeps its icon.
  const first = { ...item, icon: item.icon || made[0]!.icon, title: made[0]!.title, text: made[0]!.text };
  model.value = [...model.value.slice(0, index), first, ...made.slice(1), ...model.value.slice(index + 1)];
  void rows.value?.focusRow(index + made.length - 1);
}
</script>

<template>
  <LandingBuilderRows ref="rows" v-model="model" :noun="noun" :name-of="nameOf">
    <template #default="{ item, index }">
      <LandingBuilderIconPicker v-if="icons" v-model="item.icon" :text="wordsOf(item)" :label="`Icon for ${nameOf(item)}`" @update:model-value="onIconChosen(item)" />
      <div class="min-w-0 flex-1 space-y-1" @focusin="onRowFocus(item)" @focusout="onRowLeave(item)">
        <AppInput
          v-if="showTitle(item)"
          v-model="item.title"
          class="pointer-coarse:h-[44px]"
          :placeholder="placeholder"
          :aria-label="`Title of ${noun} ${index + 1}`"
          @keydown.enter="onEnter($event, index)"
          @keydown.backspace="onBackspace($event, index)"
          @paste="onPaste($event, index)"
        />
        <AppInput
          v-model="item.text"
          class="pointer-coarse:h-[44px]"
          :placeholder="showTitle(item) ? 'A few more words (optional)' : placeholder"
          :aria-label="showTitle(item) ? `Description of ${noun} ${index + 1}` : `${noun} ${index + 1}`"
          @keydown.enter="onEnter($event, index)"
          @keydown.backspace="onBackspace($event, index)"
          @paste="onPaste($event, index)"
        />
      </div>
    </template>
    <!-- Width is worked out; a row stored as wide can still be let go. -->
    <template #menu="{ item }">
      <DropdownMenuItem v-if="item.wide" @select="item.wide = false">Stop spanning the full width</DropdownMenuItem>
    </template>
    <template #footer>
      <AppButton type="button" variant="outline" size="sm" class="pointer-coarse:h-[44px]" data-add-row @click="rows?.insert(model.length, [make()])">
        <Icon name="lucide:plus" class="mr-1.5 size-4" /> Add {{ noun }}
      </AppButton>
    </template>
  </LandingBuilderRows>
</template>
