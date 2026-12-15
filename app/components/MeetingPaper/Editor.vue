<script setup lang="ts">
/**
 * MeetingPaperEditor — the block editor for an agenda (and, from MP.4, minutes;
 * docs/plan-meeting-papers.md §3). Item, section and paragraph blocks are
 * edited here; a callout or any block this editor does not know passes to the
 * `block` slot, and MP.4 adds its own row kinds and add buttons through
 * `add-extra`. v-model is the paper's blocks, plain data, saved whole.
 *
 * Keys: Enter adds a line (splitting at the caret), Tab and Shift+Tab nest and
 * un-nest, Backspace on an empty line removes it, Alt+↑/↓ moves, ↑/↓ walk the
 * lines. Esc releases Tab for one press so a keyboard user can leave; Shift+Tab
 * at the left edge leaves too. The editing itself is core/shared/meetings/paper/edit.ts.
 * Each line has the same actions as visible buttons while it is the active one.
 */
import { PAPER_LIMITS, newBlockId, plannedMinutes, type PaperBlock, type PaperKind } from "#core/shared/meetings/paper/blocks";
import { addAfter, blankItem, canNest, canUnnest, moveBlock, nest, neighborOf, patchBlock, removeBlock, reorderList, splitItem, unnest, type EditResult } from "#core/shared/meetings/paper/edit";
import { paperRows } from "#core/shared/meetings/paper/numbering";
import { PAPER_EDITOR, type PaperAction, type PaperEditorCtx } from "#core/app/utils/paper-editor-context";

const props = withDefaults(
  defineProps<{
    modelValue: PaperBlock[];
    kind?: PaperKind;
    disabled?: boolean;
    pastMinutes?: { id: string; label: string } | null;
  }>(),
  { kind: "agenda", disabled: false, pastMinutes: null }
);
const emit = defineEmits<{ "update:modelValue": [blocks: PaperBlock[]] }>();

const root = ref<HTMLElement | null>(null);
const activeId = ref<string | null>(null);
const detailsOpen = ref<ReadonlySet<string>>(new Set());
const notice = ref("");
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
/** Esc was pressed: the next Tab moves on instead of nesting. */
const tabReleased = ref(false);

const blocks = computed(() => props.modelValue);
const labels = computed(() => new Map(paperRows(blocks.value).map((r) => [r.id, r.label])));
const planned = computed(() => plannedMinutes(blocks.value));

function say(text: string) {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.value = ""), 5000);
}
onBeforeUnmount(() => clearTimeout(noticeTimer));

/** Put the caret in a block's text field once the list has redrawn. */
async function focusBlock(id: string, caret?: number | "end") {
  for (let tries = 0; tries < 3; tries++) {
    await nextTick();
    const el = root.value?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-paper-field="${CSS.escape(id)}"]`);
    if (!el) continue;
    el.focus();
    const at = caret === "end" || caret === undefined ? el.value.length : Math.min(caret, el.value.length);
    try {
      el.setSelectionRange(at, at);
    } catch {
      /* a field type with no caret */
    }
    activeId.value = id;
    return;
  }
}

function apply(result: EditResult, caret?: number | "end"): boolean {
  if (!result.ok) {
    say(result.reason);
    return false;
  }
  emit("update:modelValue", result.blocks);
  if (result.focus) void focusBlock(result.focus, caret);
  else activeId.value = null;
  return true;
}

const caretOf = (e: Event) => (e.target as HTMLInputElement | null)?.selectionStart ?? 0;

function run(action: PaperAction, id: string, caret?: number | "end") {
  if (props.disabled) return;
  const keep = caret ?? "end";
  if (action === "nest") apply(nest(blocks.value, id), keep);
  else if (action === "unnest") apply(unnest(blocks.value, id), keep);
  else if (action === "up") apply(moveBlock(blocks.value, id, -1), keep);
  else if (action === "down") apply(moveBlock(blocks.value, id, 1), keep);
  else if (action === "remove") apply(removeBlock(blocks.value, id), "end");
  else apply(addAfter(blocks.value, id, blankItem()), 0);
}

function onRowKey(e: KeyboardEvent, b: PaperBlock) {
  if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  // The sortable around the row also listens for Alt+arrows; this row has handled it.
  e.stopPropagation();
  run(e.key === "ArrowUp" ? "up" : "down", b.id, e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ? caretOf(e) : "end");
}

function onKey(e: KeyboardEvent, b: PaperBlock) {
  if (e.isComposing || props.disabled) return;
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  if (e.key === "Escape") {
    tabReleased.value = true;
    say("Tab now moves on. Any other key goes back to nesting.");
    return;
  }
  if (e.key === "Tab") {
    if (tabReleased.value || b.type !== "item") return;
    // Shift+Tab at the left edge is the way out, not a refusal.
    if (e.shiftKey && !canUnnest(blocks.value, b.id)) return;
    e.preventDefault();
    run(e.shiftKey ? "unnest" : "nest", b.id, caretOf(e));
    return;
  }
  if (e.key === "Shift") return;
  if (tabReleased.value) {
    tabReleased.value = false;
    notice.value = "";
  }
  if (e.altKey || e.ctrlKey || e.metaKey) return;

  if (e.key === "Enter" && !e.shiftKey && b.type !== "paragraph") {
    e.preventDefault();
    // Enter on an empty nested line steps it back out, as in any outliner.
    if (b.type === "item" && el.value === "" && canUnnest(blocks.value, b.id)) return void run("unnest", b.id, 0);
    apply(splitItem(blocks.value, b.id, caretOf(e)), 0);
    return;
  }
  if (e.key === "Backspace" && el.value === "") {
    e.preventDefault();
    run("remove", b.id);
    return;
  }
  if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && b.type !== "paragraph") {
    const to = neighborOf(blocks.value, b.id, e.key === "ArrowUp" ? -1 : 1);
    if (to) {
      e.preventDefault();
      void focusBlock(to, caretOf(e));
    }
  }
}

function setText(id: string, field: "text" | "title", value: string) {
  emit("update:modelValue", patchBlock(blocks.value, id, { [field]: value }));
}

function setDetail(id: string, patch: Record<string, unknown>) {
  emit("update:modelValue", patchBlock(blocks.value, id, patch));
}

function toggleDetails(id: string) {
  const next = new Set(detailsOpen.value);
  if (!next.delete(id)) next.add(id);
  detailsOpen.value = next;
}

function can(action: "nest" | "unnest" | "up" | "down", id: string) {
  if (props.disabled) return false;
  if (action === "nest") return canNest(blocks.value, id);
  if (action === "unnest") return canUnnest(blocks.value, id);
  return moveBlock(blocks.value, id, action === "up" ? -1 : 1).ok;
}

function reorder(parentId: string | null, ids: string[]) {
  const r = reorderList(blocks.value, parentId, ids);
  if (r.ok) emit("update:modelValue", r.blocks);
  else say(r.reason);
}

const ctx: PaperEditorCtx = {
  kind: props.kind,
  blocks,
  labels,
  disabled: computed(() => props.disabled),
  activeId,
  detailsOpen,
  pastMinutes: computed(() => props.pastMinutes),
  onKey,
  onRowKey,
  onFocus: (id) => (activeId.value = id),
  setText,
  setDetail,
  toggleDetails,
  run: (a, id) => run(a, id),
  can,
  reorder,
};
provide(PAPER_EDITOR, ctx);

function add(block: PaperBlock) {
  apply(addAfter(blocks.value, null, block), 0);
}
const addItem = () => add(blankItem());
const addSection = () => add({ id: newBlockId(), type: "section", title: "" });
const addParagraph = () => add({ id: newBlockId(), type: "paragraph", text: "" });

function onFocusOut(e: FocusEvent) {
  if (!root.value?.contains(e.relatedTarget as Node | null)) tabReleased.value = false;
}

defineExpose({ focusBlock, apply, add });
</script>

<template>
  <div ref="root" class="space-y-3" data-testid="paper-editor" @focusout="onFocusOut">
    <p id="paper-editor-keys" class="type-meta hidden md:block">
      Enter adds a line · Tab nests, Shift+Tab un-nests · Alt+↑ ↓ moves · Backspace on an empty line removes it · Esc, then Tab, moves on
    </p>
    <MeetingPaperEditorRows :blocks="blocks" :parent-id="null" :depth="1">
      <template v-if="$slots.block" #block="slotProps"><slot name="block" v-bind="slotProps" /></template>
    </MeetingPaperEditorRows>

    <div class="flex flex-wrap items-center gap-2" data-testid="paper-add-row">
      <AppButton type="button" variant="outline" size="sm" :disabled="disabled || blocks.length >= PAPER_LIMITS.blocks" data-testid="paper-add-item" @click="addItem">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />Item
      </AppButton>
      <AppButton type="button" variant="outline" size="sm" :disabled="disabled" data-testid="paper-add-section" @click="addSection">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />Section
      </AppButton>
      <AppButton type="button" variant="outline" size="sm" :disabled="disabled" data-testid="paper-add-paragraph" @click="addParagraph">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />Paragraph
      </AppButton>
      <!-- MP.4 adds the Callout button here. -->
      <slot name="add-extra" :add="add" />
      <p v-if="planned > 0" class="type-meta ml-auto" data-testid="paper-planned">{{ planned }} min planned</p>
    </div>
    <p class="type-meta min-h-5" role="status" data-testid="paper-notice">{{ notice }}</p>
  </div>
</template>
