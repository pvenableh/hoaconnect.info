<script setup lang="ts">
/**
 * The one confirm for Post and Post changes (docs/plan-meeting-papers.md §5). It
 * says what posting does, in order. MP.6 puts the "email N owners" tick box in
 * the `send` slot and reads `recipients` from the dry run; MP.5's PDF line joins
 * the list when posting draws one.
 */
const props = defineProps<{
  open: boolean;
  /** An earlier version is already posted: this is Post changes. */
  revising: boolean;
  /** "agenda" or "minutes", in the community's words. */
  word: string;
  saving: boolean;
  root: (el: any) => void;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; confirm: [] }>();
const title = computed(() => (props.revising ? `Post your changes to the ${props.word}?` : `Post the ${props.word}?`));
</script>

<template>
  <AppBottomSheet :open="open" :title="title" description="One step, in this order." size="sm" @update:open="emit('update:open', $event)">
    <form :ref="root" class="space-y-4 py-2" data-testid="paper-post-form" @submit.prevent="emit('confirm')">
      <ol class="list-decimal space-y-1 pl-5 text-sm t-text">
        <li>Freezes what you wrote as the posted {{ word }}.</li>
        <li>Shows it on the meeting page to everyone the meeting is open to.</li>
        <li>Updates the plain-text {{ word }} the reminder email and the assistant read.</li>
      </ol>
      <p v-if="revising" class="type-meta">Members keep seeing the posted version until you post, and this replaces it.</p>
      <!-- MP.6: the "Email N owners" tick box goes in this slot. -->
      <div data-testid="paper-send-slot"><slot name="send" /></div>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="submit" :saving="saving" saving-label="Posting…" data-testid="paper-post-confirm">{{ revising ? "Post changes" : "Post" }}</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
