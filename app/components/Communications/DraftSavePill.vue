<script setup lang="ts">
// The composer's "Edited / Saving… / Saved" note. A failed save says why on
// hover, and pressing it tries again.
import type { DraftSaveState } from "#core/app/composables/useEmailDraft";

defineProps<{ state: DraftSaveState; /** Why the last save failed. */ reason?: string }>();
const emit = defineEmits<{ (e: "retry"): void }>();

const LABELS: Record<DraftSaveState, string> = {
  idle: "",
  edited: "Edited",
  // allow-saving-state: autosave, behind the typing: no button was pressed and nothing freezes
  saving: "Saving…",
  saved: "Saved",
  failed: "Couldn't save. Try again",
};
</script>

<template>
  <span
    class="inline-flex items-center text-sm t-text-muted"
    role="status"
    aria-live="polite"
    data-testid="draft-save-state"
    :data-state="state"
  >
    <AppButton v-if="state === 'failed'" variant="outline" size="sm" class="text-destructive" :title="reason" @click="emit('retry')">
      <Icon name="lucide:rotate-cw" class="mr-1.5 h-3.5 w-3.5" />
      {{ LABELS.failed }}
    </AppButton>
    <template v-else-if="state !== 'idle'">
      <Icon v-if="state === 'saving'" name="lucide:loader-2" class="mr-1.5 h-3.5 w-3.5 animate-spin" />
      <Icon v-else-if="state === 'saved'" name="lucide:check" class="mr-1.5 h-3.5 w-3.5" />
      {{ LABELS[state] }}
    </template>
  </span>
</template>
