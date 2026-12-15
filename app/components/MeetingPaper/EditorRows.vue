<script setup lang="ts">
/**
 * One list of a meeting paper's blocks, drawn by MeetingPaperEditor: the top
 * level, or an item's children (this component draws itself for those). Each list
 * is an AppSortable, so a block is dragged by its grip within its own level;
 * moving between levels is Tab and Shift+Tab.
 */
import { isPastMinutesItem } from "#core/shared/meetings/paper/edit";
import { parseMotion } from "#core/shared/meetings/paper/motion";
import { CALLOUT_LABEL } from "#core/shared/meetings/paper/callout";
import type { ItemBlock, PaperBlock } from "#core/shared/meetings/paper/blocks";
import { PAPER_EDITOR } from "#core/app/utils/paper-editor-context";

const props = defineProps<{ blocks: readonly PaperBlock[]; parentId: string | null; depth: number }>();
const ctx = inject(PAPER_EDITOR)!;

const list = computed({
  get: () => props.blocks as PaperBlock[],
  set: (next) => ctx.reorder(props.parentId, next.map((b) => b.id)),
});

const asItem = (b: PaperBlock) => b as ItemBlock;
const detailLine = (b: ItemBlock) => [b.presenter, b.minutes ? `${b.minutes} min` : "", b.note ? "note" : ""].filter(Boolean).join(" · ");
const nameOf = (b: PaperBlock) =>
  (b.type === "item" ? b.text : b.type === "section" ? b.title : b.type === "paragraph" ? b.text : b.type === "callout" ? `${b.title || CALLOUT_LABEL[b.kind]} callout` : "") || "blank line";
const kindWord = (b: PaperBlock) => (b.type === "item" ? "item" : b.type);
const calloutWord = (b: PaperBlock) => (b.type === "callout" ? b.kind : "");
/** A line in the minutes is not an agenda item. */
const lineWord = (depth: number) => (depth > 1 ? "Sub-item" : ctx.kind === "agenda" ? "Agenda item" : "Item");
const minutesInput = (b: ItemBlock) => (b.minutes ? String(b.minutes) : "");

function setMinutes(id: string, raw: string) {
  const n = Number(raw);
  ctx.setDetail(id, { minutes: raw.trim() !== "" && Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 600) : undefined });
}
/** A paragraph that reads as a motion in minutes: offered as a filled Decisions row, never forced. */
const motionOffered = (b: PaperBlock) => ctx.kind === "minutes" && b.type === "paragraph" && parseMotion(b.text) !== null;
const showLink = (b: ItemBlock) => !!ctx.pastMinutes.value && !b.minutesMeeting && isPastMinutesItem(b.text);
</script>

<template>
  <AppSortable
    :model-value="list"
    item-key="id"
    :label="ctx.kind"
    handle=".paper-grip"
    orientation="vertical"
    :disabled="ctx.disabled.value"
    :item-name="nameOf"
    :undo="false"
    class="space-y-1"
    :class="depth > 1 && 'ml-6 md:ml-8'"
    @update:model-value="list = $event"
  >
    <template #item="{ element: b }">
      <div :data-paper-block="b.id" :data-paper-type="b.type">
        <div
          class="paper-row flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg py-0.5"
          :class="ctx.activeId.value === b.id && 'paper-row--active'"
          @keydown="ctx.onRowKey($event, b)"
        >
          <AppButton
            type="button"
            size="icon"
            variant="ghost"
            class="paper-grip h-8 w-8 shrink-0 cursor-grab touch-none"
            tabindex="-1"
            :disabled="ctx.disabled.value"
            :aria-label="`Drag ${nameOf(b)} to reorder`"
          >
            <Icon name="lucide:grip-vertical" class="size-4 t-text-muted" aria-hidden="true" />
          </AppButton>

          <template v-if="b.type === 'item'">
            <span class="w-6 shrink-0 text-right type-meta tabular-nums" aria-hidden="true">{{ ctx.labels.value.get(b.id) }}</span>
            <input
              :value="b.text"
              :data-paper-field="b.id"
              type="text"
              class="glass-field min-w-0 flex-1 rounded-lg px-3 py-2 text-sm t-text"
              :placeholder="lineWord(depth)"
              :aria-label="`${ctx.labels.value.get(b.id) ?? ''} ${lineWord(depth)}`.trim()"
              aria-describedby="paper-editor-keys"
              autocomplete="off"
              :disabled="ctx.disabled.value"
              @input="ctx.setText(b.id, 'text', ($event.target as HTMLInputElement).value)"
              @focus="ctx.onFocus(b.id)"
              @keydown="ctx.onKey($event, b)"
            />
            <span v-if="detailLine(asItem(b)) && !ctx.detailsOpen.value.has(b.id)" class="type-meta max-w-full truncate" data-testid="paper-detail-line">{{ detailLine(asItem(b)) }}</span>
          </template>

          <template v-else-if="b.type === 'section'">
            <input
              :value="b.title"
              :data-paper-field="b.id"
              type="text"
              class="glass-field min-w-0 flex-1 rounded-lg px-3 py-2 text-sm font-semibold t-text"
              placeholder="Section title"
              aria-label="Section title"
              aria-describedby="paper-editor-keys"
              autocomplete="off"
              :disabled="ctx.disabled.value"
              @input="ctx.setText(b.id, 'title', ($event.target as HTMLInputElement).value)"
              @focus="ctx.onFocus(b.id)"
              @keydown="ctx.onKey($event, b)"
            />
          </template>

          <template v-else-if="b.type === 'paragraph'">
            <textarea
              :value="b.text"
              :data-paper-field="b.id"
              rows="3"
              class="glass-field field-sizing-content min-h-20 min-w-0 flex-1 rounded-lg px-3 py-2 text-sm t-text"
              placeholder="Write a paragraph"
              aria-label="Paragraph"
              aria-describedby="paper-editor-keys"
              :disabled="ctx.disabled.value"
              @input="ctx.setText(b.id, 'text', ($event.target as HTMLTextAreaElement).value)"
              @focus="ctx.onFocus(b.id)"
              @keydown="ctx.onKey($event, b)"
            />
          </template>

          <!-- A callout, or a block this editor does not draw: MP.4 passes its own row through this slot. -->
          <div v-else class="min-w-0 flex-1">
            <slot name="block" :block="b" :depth="depth">
              <MeetingPaperCalloutRow v-if="b.type === 'callout'" :block="b" />
              <p v-else class="rounded-lg px-3 py-2 text-sm t-text-secondary t-bg-subtle" data-testid="paper-block-placeholder">
                A {{ calloutWord(b) }} {{ kindWord(b) }}. It is kept as it is; you can move or remove it here.
              </p>
            </slot>
          </div>
        </div>

        <!-- The active line's controls: what the keys do, as buttons, for a phone and for anyone who prefers them. -->
        <div
          v-if="ctx.activeId.value === b.id"
          class="mt-1 flex flex-wrap items-center gap-1 pl-10"
          role="toolbar"
          :aria-label="`Actions for ${nameOf(b)}`"
          data-testid="paper-toolbar"
        >
          <AppButton v-if="b.type === 'item'" type="button" size="icon" variant="ghost" class="size-9" :disabled="!ctx.can('unnest', b.id)" aria-label="Move out one level" data-testid="paper-unnest" @click="ctx.run('unnest', b.id)">
            <Icon name="lucide:indent-decrease" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton v-if="b.type === 'item'" type="button" size="icon" variant="ghost" class="size-9" :disabled="!ctx.can('nest', b.id)" aria-label="Nest under the item above" data-testid="paper-nest" @click="ctx.run('nest', b.id)">
            <Icon name="lucide:indent-increase" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton type="button" size="icon" variant="ghost" class="size-9" :disabled="!ctx.can('up', b.id)" aria-label="Move up" data-testid="paper-up" @click="ctx.run('up', b.id)">
            <Icon name="lucide:chevron-up" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton type="button" size="icon" variant="ghost" class="size-9" :disabled="!ctx.can('down', b.id)" aria-label="Move down" data-testid="paper-down" @click="ctx.run('down', b.id)">
            <Icon name="lucide:chevron-down" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton v-if="b.type === 'item'" type="button" size="icon" variant="ghost" class="size-9" aria-label="Add an item after this one" data-testid="paper-add-after" @click="ctx.run('add-after', b.id)">
            <Icon name="lucide:corner-down-left" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton
            v-if="b.type === 'item'"
            type="button"
            variant="outline"
            size="sm"
            :aria-expanded="ctx.detailsOpen.value.has(b.id)"
            :aria-controls="`paper-details-${b.id}`"
            data-testid="paper-details-toggle"
            @click="ctx.toggleDetails(b.id)"
          >
            Details
          </AppButton>
          <AppButton v-if="ctx.kind === 'minutes' && b.type === 'paragraph' && depth === 1" type="button" variant="outline" size="sm" data-testid="paper-make-decision" @click="ctx.makeDecision(b.id)">
            <Icon name="lucide:gavel" class="size-3.5" aria-hidden="true" />Make this a decision
          </AppButton>
          <AppButton type="button" size="icon" variant="ghost" class="ml-auto size-9" aria-label="Remove" data-testid="paper-remove" @click="ctx.run('remove', b.id)">
            <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
          </AppButton>
        </div>

        <!-- A typed motion, recognised by pattern (no model): one click makes it a Decisions row, or leave it. -->
        <div v-if="motionOffered(b) && depth === 1" class="mt-1 flex flex-wrap items-center gap-2 pl-10" data-testid="paper-motion-offer">
          <span class="type-meta flex items-center gap-1"><Icon name="lucide:gavel" class="size-3.5" aria-hidden="true" />This reads like a motion.</span>
          <AppButton type="button" variant="outline" size="sm" data-testid="paper-motion-accept" @click="ctx.makeDecision(b.id)">Add it to Decisions</AppButton>
        </div>

        <div v-if="b.type === 'item' && ctx.detailsOpen.value.has(b.id)" :id="`paper-details-${b.id}`" class="mt-2 grid grid-cols-1 gap-3 pl-10 sm:grid-cols-[1fr_8rem]" data-testid="paper-details">
          <div>
            <label class="type-meta" :for="`paper-presenter-${b.id}`">Presenter</label>
            <input :id="`paper-presenter-${b.id}`" :value="asItem(b).presenter ?? ''" type="text" maxlength="120" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" autocomplete="off" @input="ctx.setDetail(b.id, { presenter: ($event.target as HTMLInputElement).value })" />
          </div>
          <div>
            <label class="type-meta" :for="`paper-minutes-${b.id}`">Minutes allotted</label>
            <input :id="`paper-minutes-${b.id}`" :value="minutesInput(asItem(b))" type="number" min="1" max="600" inputmode="numeric" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" @input="setMinutes(b.id, ($event.target as HTMLInputElement).value)" />
          </div>
          <div class="sm:col-span-2">
            <label class="type-meta" :for="`paper-note-${b.id}`">Note</label>
            <textarea :id="`paper-note-${b.id}`" :value="asItem(b).note ?? ''" rows="2" maxlength="1000" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" @input="ctx.setDetail(b.id, { note: ($event.target as HTMLTextAreaElement).value })" />
          </div>
        </div>

        <!-- The past-minutes line may point to the last meeting's minutes: offered, never forced. -->
        <div v-if="b.type === 'item' && ctx.pastMinutes.value && (asItem(b).minutesMeeting || showLink(asItem(b)))" class="mt-1 flex flex-wrap items-center gap-2 pl-10" data-testid="paper-minutes-link">
          <template v-if="asItem(b).minutesMeeting">
            <span class="type-meta flex items-center gap-1"><Icon name="lucide:arrow-up-right" class="size-3.5" aria-hidden="true" />{{ ctx.pastMinutes.value.label }}</span>
            <AppButton type="button" variant="ghost" size="sm" @click="ctx.setDetail(b.id, { minutesMeeting: undefined })">Remove link</AppButton>
          </template>
          <AppButton v-else type="button" variant="outline" size="sm" @click="ctx.setDetail(b.id, { minutesMeeting: ctx.pastMinutes.value!.id })">
            <Icon name="lucide:link" class="size-3.5" aria-hidden="true" />Link: {{ ctx.pastMinutes.value.label }}
          </AppButton>
        </div>

        <MeetingPaperEditorRows v-if="b.type === 'item' && b.children.length" :blocks="b.children" :parent-id="b.id" :depth="depth + 1" />
      </div>
    </template>
  </AppSortable>
</template>

<style scoped>
.paper-row--active {
  background: color-mix(in srgb, var(--primary) 6%, transparent);
}
</style>
