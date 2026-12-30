<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import type { StoredCanvas } from "#core/shared/email/canvas";

// The email block-builder — sidebar palette + drag-drop canvas + AI wizard.
// Authoring-only: it emits the live assembled MJML (v-model:mjml) which the host
// composer writes into the email body, so the existing send/preview pipeline
// delivers it unchanged. The host previews via its own MJML preview.
const props = defineProps<{
  orgId: string | null | undefined;
  /** Open the AI wizard once, when the builder shows (the New email sheet's AI start). */ openWizard?: boolean;
}>();
// `edit`: an undo or redo changed the blocks, so the draft has an edit to save.
const emit = defineEmits<{ (e: "update:subject", value: string): void; (e: "edit"): void }>();

// v-model:mjml — the assembled document the host stores as the email content.
const mjmlOut = defineModel<string>("mjml", { default: "" });

// v-model:canvas — the blocks, saved beside the content. Read once, as the
// builder opens: the host gives it a new :key to show another canvas.
const canvasOut = defineModel<StoredCanvas | null>("canvas", { default: null });

const orgIdRef = toRef(props, "orgId");
const builder = useEmailBuilder(orgIdRef);
if (canvasOut.value) builder.load(canvasOut.value);

onMounted(() => builder.loadLibrary());
watch(orgIdRef, () => builder.loadLibrary());

// Push assembled MJML up whenever the canvas changes (empty canvas → empty body,
// so switching to the builder with no blocks doesn't clobber existing content).
watch(
  [builder.mjml, builder.stored],
  ([v, stored]) => {
    mjmlOut.value = builder.isEmpty.value ? "" : v;
    canvasOut.value = stored;
  },
  { immediate: false }
);

function stepHistory(direction: "undo" | "redo") {
  if (direction === "undo" ? builder.undo() : builder.redo()) emit("edit");
}
// Cmd-Z / Shift-Cmd-Z (Ctrl on Windows). In a text field the browser's own undo keeps the words.
const inTextField = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
function onUndoKey(e: KeyboardEvent) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || inTextField(e.target)) return;
  const k = e.key.toLowerCase();
  if (k !== "z" && !(k === "y" && e.ctrlKey && !e.metaKey)) return;
  const redo = k === "y" || e.shiftKey;
  if (redo ? !builder.canRedo.value : !builder.canUndo.value) return;
  e.preventDefault();
  stepHistory(redo ? "redo" : "undo");
}
onMounted(() => window.addEventListener("keydown", onUndoKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onUndoKey));

const showWizard = ref(false);
// "Off means off": no AI button or wizard for someone who can't draft with AI.
const { can } = useAiAccess();
const aiDraftOn = computed(() => can("draft"));
// Once, as soon as AI is known to be allowed: someone who can't draft with AI just gets the builder.
let wizardAsked = false;
watch(
  aiDraftOn,
  (on) => {
    if (!on || !props.openWizard || wizardAsked) return;
    wizardAsked = true;
    showWizard.value = true;
  },
  { immediate: true }
);
function onAiApply(payload: { subject: string; previewText: string; sections: any[] }) {
  builder.populateFromAI(payload.sections);
  if (payload.subject) emit("update:subject", payload.subject);
}
</script>

<template>
  <div class="rounded-xl border t-border overflow-hidden">
    <!-- Toolbar -->
    <div class="flex items-center justify-between gap-2 px-3 py-2 border-b t-border t-bg-subtle/50">
      <span class="text-xs font-medium t-text-secondary flex items-center gap-1.5">
        <Icon name="lucide:layout-template" class="w-3.5 h-3.5" />
        {{ builder.canvas.value.length }} block{{ builder.canvas.value.length === 1 ? "" : "s" }}
      </span>
      <div class="flex items-center gap-1.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Undo"
          title="Undo (⌘Z)"
          :disabled="!builder.canUndo.value"
          @click="stepHistory('undo')"
        >
          <Icon name="lucide:undo-2" class="w-3.5 h-3.5" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Redo"
          title="Redo (⇧⌘Z)"
          :disabled="!builder.canRedo.value"
          @click="stepHistory('redo')"
        >
          <Icon name="lucide:redo-2" class="w-3.5 h-3.5" />
        </AppButton>
        <AppButton v-if="builder.canvas.value.length" type="button" variant="ghost" size="sm" class="text-xs" @click="builder.clear()">
          <Icon name="lucide:eraser" class="w-3.5 h-3.5 mr-1" />
          Clear
        </AppButton>
        <AppButton v-if="aiDraftOn" type="button" variant="outline" size="sm" @click="showWizard = true">
          <Icon name="lucide:sparkles" class="w-3.5 h-3.5 mr-1.5" />
          Generate with AI
        </AppButton>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-[240px_1fr]">
      <!-- Palette -->
      <div class="border-b sm:border-b-0 sm:border-r t-border max-h-[520px] sm:max-h-[640px]">
        <EmailBuilderSidebar :library="builder.library.value" :loading="builder.loadingLibrary.value" @add="builder.addBlock($event)" />
      </div>

      <!-- Canvas -->
      <div class="p-3 t-bg-subtle/30 max-h-[520px] sm:max-h-[640px] overflow-y-auto">
        <EmailBuilderCanvas
          :blocks="builder.canvas.value"
          @remove="builder.removeBlock($event)"
          @move="builder.moveBlock($event.id, $event.direction)"
          @duplicate="builder.duplicateBlock($event)"
          @update-vars="builder.updateVariables($event.id, $event.vars)"
          @reorder="builder.setOrder($event)"
        />
      </div>
    </div>

    <EmailBuilderAiWizard v-if="aiDraftOn" v-model:open="showWizard" :org-id="orgId" @apply="onAiApply" />
  </div>
</template>
