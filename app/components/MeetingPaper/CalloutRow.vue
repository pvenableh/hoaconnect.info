<script setup lang="ts">
/**
 * One callout in the editor (docs/plan-meeting-papers.md §2, §4): a boxed table
 * of one of four kinds, filled in rather than designed. Rows are added, removed
 * and reordered with buttons or the keyboard (Enter in a row's last field adds
 * the next row, Alt+↑/↓ moves the row). Who moved, seconded or owns an action is
 * free text, with the community's roster offered as you type.
 */
import type { CalloutBlock, DecisionResult } from "#core/shared/meetings/paper/blocks";
import { DECISION_RESULTS } from "#core/shared/meetings/paper/blocks";
import { RESULT_LABEL } from "#core/shared/meetings/paper/decisions";
import { CALLOUT_LABEL, addRow, moveRow, patchCallout, patchRow, removeRow } from "#core/shared/meetings/paper/callout";
import { PAPER_EDITOR } from "#core/app/utils/paper-editor-context";

const props = defineProps<{ block: CalloutBlock }>();
const ctx = inject(PAPER_EDITOR)!;
const root = ref<HTMLElement | null>(null);

const rows = computed(() => (props.block.kind === "note" ? [] : (props.block.rows as Array<Record<string, any>>)));
const noteText = computed(() => (props.block.kind === "note" ? props.block.text : ""));
const label = computed(() => CALLOUT_LABEL[props.block.kind]);
const uid = useId();

function put(next: CalloutBlock) {
  ctx.setBlock(props.block.id, next);
}

async function focusRow(rowId: string | null) {
  await nextTick();
  if (!rowId) return;
  const el = root.value?.querySelector<HTMLElement>(`[data-row-first="${CSS.escape(rowId)}"]`);
  el?.focus();
  ctx.onFocus(props.block.id);
}

function run(result: ReturnType<typeof addRow>) {
  if ("reason" in result) return ctx.say(result.reason);
  put(result.callout);
  void focusRow(result.focus);
}

const setCell = (rowId: string, field: string, value: string) => put(patchRow(props.block, rowId, { [field]: value }));

function onCellKey(e: KeyboardEvent, rowId: string, last: boolean) {
  if (e.isComposing || ctx.disabled.value) return;
  if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    // The block around this row also listens for Alt+arrows; the row has handled it.
    e.stopPropagation();
    run(moveRow(props.block, rowId, e.key === "ArrowUp" ? -1 : 1));
    void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-row-first="${CSS.escape(rowId)}"]`)?.focus());
    return;
  }
  if (e.key === "Enter" && !e.shiftKey && last && !(e.target instanceof HTMLTextAreaElement)) {
    e.preventDefault();
    run(addRow(props.block, rowId));
  }
}

function resultValue(r: Record<string, any>): string {
  return r.result ?? "";
}
const resultLabel = (v: DecisionResult) => RESULT_LABEL[v];
const rowName = (i: number) => `${label.value} row ${i + 1}`;
</script>

<template>
  <div ref="root" class="paper-callout-edit space-y-3" :data-callout-kind="block.kind" data-paper-callout role="group" :aria-label="`${label} callout`">
    <div class="flex flex-wrap items-center gap-2">
      <span class="type-micro t-text-secondary" data-testid="callout-kind">{{ label }}</span>
      <input
        :value="block.title ?? ''"
        type="text"
        maxlength="300"
        class="glass-field min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm t-text"
        placeholder="Title (optional)"
        :aria-label="`${label} title`"
        autocomplete="off"
        :disabled="ctx.disabled.value"
        @input="put(patchCallout(block, { title: ($event.target as HTMLInputElement).value }))"
        @focus="ctx.onFocus(block.id)"
      />
    </div>

    <textarea
      v-if="block.kind === 'note'"
      :value="noteText"
      rows="3"
      class="glass-field field-sizing-content min-h-20 w-full rounded-lg px-3 py-2 text-sm t-text"
      placeholder="e.g. Executive session held; no votes taken"
      :aria-label="`${label} text`"
      :disabled="ctx.disabled.value"
      data-testid="callout-note"
      @input="put(patchCallout(block, { text: ($event.target as HTMLTextAreaElement).value }))"
      @focus="ctx.onFocus(block.id)"
    />

    <template v-else>
      <ul class="space-y-2" role="list">
        <li v-for="(r, i) in rows" :key="r.id" class="paper-callout-edit__row rounded-lg p-2" :data-callout-row="r.id" :aria-label="rowName(i)">
          <!-- Decisions: what was decided, who moved, who seconded, the result and the tally. -->
          <div v-if="block.kind === 'decisions'" class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div class="sm:col-span-3">
              <label class="type-meta" :for="`${uid}-d-${r.id}`">Decision</label>
              <input :id="`${uid}-d-${r.id}`" :data-row-first="r.id" :value="r.decision" type="text" maxlength="500" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="e.g. Approve the 2027 budget" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'decision', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div>
              <label class="type-meta" :for="`${uid}-m-${r.id}`">Moved by</label>
              <input :id="`${uid}-m-${r.id}`" :value="r.movedBy" type="text" maxlength="500" :list="ctx.rosterListId" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'movedBy', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div>
              <label class="type-meta" :for="`${uid}-s-${r.id}`">Seconded</label>
              <input :id="`${uid}-s-${r.id}`" :value="r.seconded" type="text" maxlength="500" :list="ctx.rosterListId" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'seconded', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="type-meta" :for="`${uid}-r-${r.id}`">Result</label>
                <select :id="`${uid}-r-${r.id}`" :value="resultValue(r)" class="glass-field mt-1 w-full rounded-lg px-2 py-2 text-sm t-text" :disabled="ctx.disabled.value" @change="setCell(r.id, 'result', ($event.target as HTMLSelectElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)">
                  <option value="">Not recorded</option>
                  <option v-for="v in DECISION_RESULTS" :key="v" :value="v">{{ resultLabel(v) }}</option>
                </select>
              </div>
              <div>
                <label class="type-meta" :for="`${uid}-t-${r.id}`">Tally</label>
                <input :id="`${uid}-t-${r.id}`" :value="r.tally ?? ''" type="text" maxlength="40" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="4 to 1" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'tally', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, true)" @focus="ctx.onFocus(block.id)" />
              </div>
            </div>
          </div>

          <!-- Action items: the action, its owner (free text or the roster), and when it is due. -->
          <div v-else-if="block.kind === 'actions'" class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <label class="type-meta" :for="`${uid}-a-${r.id}`">Action</label>
              <input :id="`${uid}-a-${r.id}`" :data-row-first="r.id" :value="r.action" type="text" maxlength="500" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="e.g. Get three roof quotes" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'action', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div>
              <label class="type-meta" :for="`${uid}-o-${r.id}`">Owner</label>
              <input :id="`${uid}-o-${r.id}`" :value="r.owner" type="text" maxlength="500" :list="ctx.rosterListId" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="A name, or pick a member" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'owner', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div>
              <label class="type-meta" :for="`${uid}-u-${r.id}`">Due</label>
              <input :id="`${uid}-u-${r.id}`" :value="r.due" type="text" maxlength="500" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="e.g. Feb 1" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'due', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, true)" @focus="ctx.onFocus(block.id)" />
            </div>
          </div>

          <!-- Key figures: a label and its value. -->
          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div>
              <label class="type-meta" :for="`${uid}-l-${r.id}`">Label</label>
              <input :id="`${uid}-l-${r.id}`" :data-row-first="r.id" :value="r.label" type="text" maxlength="500" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="e.g. Reserve balance" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'label', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, false)" @focus="ctx.onFocus(block.id)" />
            </div>
            <div>
              <label class="type-meta" :for="`${uid}-v-${r.id}`">Value</label>
              <input :id="`${uid}-v-${r.id}`" :value="r.value" type="text" maxlength="500" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" placeholder="e.g. $212,400" autocomplete="off" :disabled="ctx.disabled.value" @input="setCell(r.id, 'value', ($event.target as HTMLInputElement).value)" @keydown="onCellKey($event, r.id, true)" @focus="ctx.onFocus(block.id)" />
            </div>
          </div>

          <div class="mt-1 flex items-center justify-end gap-1" role="group" :aria-label="`${rowName(i)} actions`">
            <AppButton type="button" size="icon" variant="ghost" class="size-9" :disabled="ctx.disabled.value || i === 0" :aria-label="`Move ${rowName(i)} up`" data-testid="callout-row-up" @click="run(moveRow(block, r.id, -1))">
              <Icon name="lucide:chevron-up" class="size-4" aria-hidden="true" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-9" :disabled="ctx.disabled.value || i === rows.length - 1" :aria-label="`Move ${rowName(i)} down`" data-testid="callout-row-down" @click="run(moveRow(block, r.id, 1))">
              <Icon name="lucide:chevron-down" class="size-4" aria-hidden="true" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-9" :disabled="ctx.disabled.value" :aria-label="`Remove ${rowName(i)}`" data-testid="callout-row-remove" @click="run(removeRow(block, r.id))">
              <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
            </AppButton>
          </div>
        </li>
      </ul>
      <p v-if="!rows.length" class="type-meta">No rows. Add one, or remove this callout.</p>
      <AppButton type="button" variant="outline" size="sm" :disabled="ctx.disabled.value" data-testid="callout-add-row" @click="run(addRow(block, null))">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />Add a row
      </AppButton>
    </template>
  </div>
</template>

<style scoped>
.paper-callout-edit {
  border-left: 4px solid var(--primary);
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--theme-bg-tertiary);
}
.paper-callout-edit__row {
  background: color-mix(in srgb, var(--theme-bg-primary) 60%, transparent);
}
</style>
