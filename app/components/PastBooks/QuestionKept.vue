<!--
  QuestionKept — words that could not be saved, because the question changed
  under the form (docs/spec-past-books.md §14.5). Read only, to copy.
-->
<script setup lang="ts">
import type { KeptWords, OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{ store: OpenQuestionsStore; kept: KeptWords }>();
/** One object for the life of the screen; writing to it is how it is used. */
const { store } = props;

const card = ref<HTMLElement | null>(null);
const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

onMounted(() => {
  card.value?.focus();
  card.value?.scrollIntoView?.({ block: "nearest" });
});
onBeforeUnmount(() => clearTimeout(timer));

async function copy() {
  try {
    await navigator.clipboard.writeText(props.kept.words);
  } catch {
    return;
  }
  copied.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => (copied.value = false), 2000);
}

/** A follow-up is asked of a question that is answered or closed. */
const follow = computed(() => {
  const q = store.byId(props.kept.questionId);
  return store.answer?.canAsk && q && q.state !== "open" ? q.id : null;
});
const id = useId();
</script>

<template>
  <section ref="card" tabindex="-1" class="ios-card card-attention p-4 space-y-2" data-testid="question-kept" :aria-labelledby="`${id}-message`">
    <p :id="`${id}-message`" class="text-sm font-medium t-text" role="alert">{{ kept.message }}</p>
    <p v-if="kept.question" class="text-sm t-text-muted whitespace-pre-line break-words">{{ kept.question }}</p>
    <div class="max-w-2xl space-y-1">
      <Label :for="`${id}-words`">What you wrote</Label>
      <AppTextarea :id="`${id}-words`" :model-value="kept.words" rows="3" readonly />
    </div>
    <div class="flex flex-wrap justify-end gap-2">
      <AppButton size="sm" variant="ghost" class="min-h-11 sm:min-h-0" data-testid="kept-done" @click="store.dismissKept(kept.key)">Done</AppButton>
      <AppButton v-if="follow" size="sm" variant="ghost" class="min-h-11 sm:min-h-0" @click="store.asking = `follow:${follow}`">Ask a Follow-up</AppButton>
      <AppButton size="sm" variant="outline" class="min-h-11 sm:min-h-0" data-testid="kept-copy" @click="copy">{{ copied ? "Copied" : "Copy" }}</AppButton>
    </div>
  </section>
</template>
