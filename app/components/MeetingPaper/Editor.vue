<script setup lang="ts">
/**
 * MeetingPaperEditor — the block editor for an agenda and for minutes
 * (docs/plan-meeting-papers.md §3, §4). Item, section, paragraph and callout
 * blocks are edited here; any block it does not know passes to the `block`
 * slot, and `add-extra` adds buttons to the add row. v-model is the paper's
 * blocks, plain data, saved whole.
 *
 * Paste into a line sorts what arrives (Word, Google Docs, an email, plain text)
 * into blocks and shows a preview first; a short one-line paste stays ordinary.
 * In minutes, a paragraph that reads as a motion is offered as a Decisions row,
 * and "Make this a decision" does the same for any paragraph.
 *
 * Keys: Enter adds a line (splitting at the caret), Tab and Shift+Tab nest and
 * un-nest, Backspace on an empty line removes it, Alt+↑/↓ moves, ↑/↓ walk the
 * lines. Esc releases Tab for one press so a keyboard user can leave; Shift+Tab
 * at the left edge leaves too. The editing itself is core/shared/meetings/paper/edit.ts.
 * Each line has the same actions as visible buttons while it is the active one.
 */
import { PAPER_LIMITS, newBlockId, plannedMinutes, type PaperBlock, type PaperKind } from "#core/shared/meetings/paper/blocks";
import { addAfter, blankItem, canNest, canUnnest, cloneBlocks, insertBlocks, moveBlock, nest, neighborOf, patchBlock, removeBlock, reorderList, splitItem, unnest, type EditResult } from "#core/shared/meetings/paper/edit";
import { CALLOUT_LABEL, blankCallout, decisionFromParagraph, replaceBlock } from "#core/shared/meetings/paper/callout";
import { CALLOUT_KINDS, type CalloutKind } from "#core/shared/meetings/paper/blocks";
import { pasteFitsReason, pasteSummary, pasteToBlocks, type PasteResult } from "#core/shared/meetings/paper/paste";
import type { AttendeeInput } from "#core/shared/meetings/paper/attendance";
import { paperRows } from "#core/shared/meetings/paper/numbering";
import { PAPER_EDITOR, type PaperAction, type PaperEditorCtx } from "#core/app/utils/paper-editor-context";

const props = withDefaults(
  defineProps<{
    modelValue: PaperBlock[];
    kind?: PaperKind;
    disabled?: boolean;
    pastMinutes?: { id: string; label: string } | null;
    /** The meeting's attendees, for the minutes' attendance block. */
    attendees?: AttendeeInput[];
    /** The meeting's recorded quorum, for the minutes' attendance block. */
    quorum?: string | null;
    savingQuorum?: boolean;
    /** The minutes are signed (the summary says changing the quorum withdraws it). */
    signed?: boolean;
    /** Names offered for an owner, a mover and a seconder. */
    roster?: string[];
    /** Where the meeting's attendees are changed. */
    meetingHref?: string | null;
  }>(),
  { kind: "agenda", disabled: false, pastMinutes: null, attendees: () => [], quorum: null, savingQuorum: false, signed: false, roster: () => [], meetingHref: null }
);
const emit = defineEmits<{ "update:modelValue": [blocks: PaperBlock[]]; "set-quorum": [value: "met" | "not_met" | null] }>();

const root = ref<HTMLElement | null>(null);
const activeId = ref<string | null>(null);
const detailsOpen = ref<ReadonlySet<string>>(new Set());
const notice = ref("");
/** One step back for the last thing that changed a lot at once (a paste, a paragraph made a decision). */
const undo = ref<{ blocks: PaperBlock[]; label: string } | null>(null);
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
  undo.value = null;
  if ("reason" in result) {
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
  undo.value = null;
  emit("update:modelValue", patchBlock(blocks.value, id, { [field]: value }));
}

function setDetail(id: string, patch: Record<string, unknown>) {
  undo.value = null;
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
  if ("reason" in r) say(r.reason);
  else emit("update:modelValue", r.blocks);
}

// ---- Callouts, decisions, undo ----
function remember(label: string) {
  undo.value = { blocks: cloneBlocks(blocks.value), label };
}
function undoLast() {
  if (!undo.value) return;
  emit("update:modelValue", undo.value.blocks);
  say("Undone.");
  undo.value = null;
}

function setBlock(id: string, block: PaperBlock) {
  undo.value = null;
  const r = replaceBlock(blocks.value, id, block);
  if (r.ok) emit("update:modelValue", r.blocks);
}

function makeDecision(id: string) {
  if (props.disabled) return;
  const before = blocks.value;
  const made = decisionFromParagraph(before, id);
  if ("reason" in made) return say(made.reason);
  undo.value = { blocks: cloneBlocks(before), label: "decision" };
  emit("update:modelValue", made.blocks);
  say(
    made.replaced
      ? made.fromMotion
        ? "Made a Decisions row from the motion. The paragraph is now the row."
        : "Made a Decisions row. The paragraph is now the row."
      : "Added a Decisions row below. The paragraph is kept as written."
  );
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-row-first="${CSS.escape(made.focus ?? "")}"]`)?.focus());
}

function addCallout(kind: CalloutKind) {
  const c = blankCallout(kind);
  const r = addAfter(blocks.value, null, c);
  if ("reason" in r) return say(r.reason);
  emit("update:modelValue", r.blocks);
  void nextTick(() => {
    const target = root.value?.querySelector<HTMLElement>(`[data-paper-block="${CSS.escape(c.id)}"] input[data-row-first], [data-paper-block="${CSS.escape(c.id)}"] textarea`);
    target?.focus();
  });
}

// ---- Paste ----
const paste = ref<{ result: PasteResult; after: string | null; reason: string | null } | null>(null);

/** A paste of one line (or one block) is an ordinary paste; anything bigger gets the preview. */
function onPaste(e: ClipboardEvent) {
  if (props.disabled) return;
  const target = e.target as HTMLElement | null;
  // Callout cells and the details fields take a plain paste; only the paper's own lines sort it.
  if (target?.closest("[data-paper-callout], [data-paper-details], [data-paper-paste]") ) return;
  if (target && !target.closest("[data-paper-field]") && target.closest("input, textarea, select")) return;
  const data = e.clipboardData;
  if (!data) return;
  const html = data.getData("text/html");
  const text = data.getData("text/plain");
  if (!html && !text) return;
  const result = pasteToBlocks({ html, text });
  const small = result.blocks.length <= 1 && !result.blocks.some((b) => b.type === "callout") && !result.error;
  if (small) return;
  e.preventDefault();
  const after = activeId.value;
  paste.value = { result, after, reason: result.error ?? pasteFitsReason(blocks.value, result.blocks) };
  void nextTick(() => root.value?.querySelector<HTMLElement>("[data-testid=paste-add], [data-testid=paste-cancel]")?.focus());
}

function cancelPaste() {
  const after = paste.value?.after;
  paste.value = null;
  if (after) void focusBlock(after, "end");
}

function acceptPaste() {
  const p = paste.value;
  if (!p || p.reason) return;
  const r = insertBlocks(blocks.value, p.after, p.result.blocks);
  if ("reason" in r) {
    p.reason = r.reason;
    return;
  }
  remember("paste");
  emit("update:modelValue", r.blocks);
  paste.value = null;
  say(`Added ${p.result.count} ${p.result.count === 1 ? "block" : "blocks"}.`);
  if (r.focus) void focusBlock(r.focus, "end");
}

function onRootKey(e: KeyboardEvent) {
  if (e.key === "Escape" && paste.value) {
    e.preventDefault();
    cancelPaste();
  }
}

const pasteBlocks = computed(() => paste.value?.result.blocks ?? []);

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
  roster: computed(() => props.roster),
  rosterListId: "paper-roster",
  setBlock,
  say,
  makeDecision,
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
  <div ref="root" class="space-y-3" data-testid="paper-editor" @focusout="onFocusOut" @paste="onPaste" @keydown.capture="onRootKey">
    <datalist :id="ctx.rosterListId"><option v-for="n in roster" :key="n" :value="n" /></datalist>
    <MeetingPaperSummary v-if="kind === 'minutes'" :blocks="blocks" :attendees="attendees" :quorum="quorum" :saving-quorum="savingQuorum" :signed="signed" :meeting-href="meetingHref" @set-quorum="emit('set-quorum', $event)" />
    <p id="paper-editor-keys" class="type-meta hidden md:block">
      Enter adds a line · Tab nests, Shift+Tab un-nests · Alt+↑ ↓ moves · Backspace on an empty line removes it · Esc, then Tab, moves on · Paste a long passage into any line and it is sorted into blocks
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
      <span class="type-meta ml-1" aria-hidden="true">Callout</span>
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Add a callout">
        <AppButton v-for="k in CALLOUT_KINDS" :key="k" type="button" variant="outline" size="sm" :disabled="disabled || blocks.length >= PAPER_LIMITS.blocks" :data-testid="`paper-add-${k}`" @click="addCallout(k)">
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />{{ CALLOUT_LABEL[k] }}
        </AppButton>
      </div>
      <slot name="add-extra" :add="add" />
      <p v-if="planned > 0" class="type-meta ml-auto" data-testid="paper-planned">{{ planned }} min planned</p>
    </div>

    <section v-if="paste" class="paste-box space-y-3" data-paper-paste data-testid="paste-preview" aria-labelledby="paste-title">
      <div>
        <h2 id="paste-title" class="type-card" data-testid="paste-count">
          {{ paste.result.count }} {{ paste.result.count === 1 ? "block" : "blocks" }} from your paste
        </h2>
        <p v-if="paste.result.count" class="type-meta">{{ pasteSummary(paste.result.counts) }}</p>
      </div>
      <p v-if="paste.reason" class="text-sm font-medium text-destructive" role="alert" data-testid="paste-reason">{{ paste.reason }}</p>
      <p v-for="n in paste.result.notes" :key="n" class="type-meta" data-testid="paste-note">{{ n }}</p>
      <div v-if="pasteBlocks.length" class="max-h-72 overflow-y-auto rounded-lg p-3 t-bg" tabindex="0" aria-label="Preview of the pasted blocks">
        <MeetingPaperView kind="agenda" :blocks="pasteBlocks" />
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <AppButton type="button" variant="outline" data-testid="paste-cancel" @click="cancelPaste">Cancel</AppButton>
        <AppButton v-if="!paste.reason" type="button" data-testid="paste-add" @click="acceptPaste">Add {{ paste.result.count === 1 ? "the block" : `all ${paste.result.count} blocks` }}</AppButton>
      </div>
    </section>

    <div class="flex min-h-5 flex-wrap items-center gap-2">
      <p class="type-meta" role="status" data-testid="paper-notice">{{ notice }}</p>
      <AppButton v-if="undo" type="button" variant="ghost" size="sm" data-testid="paper-undo" @click="undoLast">Undo {{ undo.label }}</AppButton>
    </div>
  </div>
</template>

<style scoped>
.paste-box {
  border-left: 4px solid var(--primary);
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--theme-bg-tertiary);
}
</style>
