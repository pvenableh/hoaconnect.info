<!--
  LetterCard: an outbound proposal (an email, an announcement, a board note)
  read as a letter: who it is for, the subject, the body (docs/plan-ai-companion.md §1).

  It shows only what the proposal holds. There is no Send and no "open in my
  mail app": approving makes a draft, and the sentence under the letter says
  so. Copy puts the letter on the clipboard as plain text, and says so if the
  browser refuses. The body is drawn as text, after sanitizing, never as HTML.
  Edit, approve, reject and undo stay on the card that wraps this.
-->
<script setup lang="ts">
import type { AiActionRow } from "#core/app/composables/useAiActions";
import { letterFor } from "#core/shared/ai/letter";

const props = defineProps<{ action: Pick<AiActionRow, "action_type" | "payload" | "preview"> }>();

const letter = computed(() => letterFor(props.action));

const copied = ref<"idle" | "done" | "refused">("idle");
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  if (!letter.value) return;
  try {
    await navigator.clipboard.writeText(letter.value.text);
    copied.value = "done";
  } catch {
    copied.value = "refused";
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => (copied.value = "idle"), copied.value === "done" ? 2500 : 8000);
}
onBeforeUnmount(() => timer && clearTimeout(timer));
</script>

<template>
  <div v-if="letter" class="mt-2 space-y-2" data-letter-card>
    <dl class="space-y-0.5">
      <div class="flex gap-1.5 type-meta">
        <dt class="t-text-muted shrink-0">{{ letter.toLabel }}</dt>
        <dd class="t-text" data-letter-to>{{ letter.to }}</dd>
      </div>
      <div class="flex gap-1.5 type-meta">
        <dt class="t-text-muted shrink-0">{{ letter.subjectLabel }}</dt>
        <dd class="t-text font-medium break-words" data-letter-subject>{{ letter.subject || "Not written yet" }}</dd>
      </div>
    </dl>

    <div
      class="t-bg-subtle rounded-lg p-3 max-h-64 overflow-y-auto space-y-2 type-body t-text break-words"
      role="region"
      aria-label="The letter"
      tabindex="0"
      data-letter-body
    >
      <p v-for="(para, i) in letter.paragraphs" :key="i" class="whitespace-pre-line">{{ para }}</p>
      <p v-if="!letter.paragraphs.length" class="t-text-muted">Nothing written yet.</p>
    </div>

    <p class="type-meta t-text-muted" data-letter-draft-note>{{ letter.draftNote }}</p>

    <div class="flex flex-wrap items-center gap-2">
      <AppButton type="button" size="sm" variant="ghost" :disabled="!letter.paragraphs.length" @click="copy">
        <Icon name="lucide:copy" class="w-3.5 h-3.5 mr-1" /> Copy
      </AppButton>
      <p class="type-meta t-text-muted" role="status" data-letter-copy-status>
        <template v-if="copied === 'done'">Copied as plain text.</template>
        <template v-else-if="copied === 'refused'">Your browser wouldn't copy it. Select the text above and copy it yourself.</template>
      </p>
    </div>
  </div>
</template>
