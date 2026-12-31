<!--
  QuestionsWaiting — "Waiting for you" above the past years
  (docs/spec-past-books.md §14.5). A helper also keeps a link to their
  earlier questions, answered or closed, since they have no Open questions list.
-->
<script setup lang="ts">
import { earlierForMe, type OpenQuestion } from "./open-questions";
import type { OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{ store: OpenQuestionsStore; orgId: string; helper?: boolean; canGrant?: boolean }>();

const questions = computed(() => props.store.answer?.questions ?? []);
/** An answer whose file did not attach stays here until the file is tried again or left. */
const ids = computed(() => [...new Set([...(props.store.answer?.waiting ?? []), ...Object.keys(props.store.fileFailed)])]);
const waiting = computed(() => ids.value.map((id) => props.store.byId(id)).filter((q): q is OpenQuestion => !!q));
const mine = computed(() => (props.helper ? earlierForMe(questions.value, ids.value) : []));
const shown = ref(false);
/** A helper's linked question may be among the earlier ones. */
watch(() => props.store.linked, (id) => {
  if (id && mine.value.some((q) => q.id === id)) shown.value = true;
}, { immediate: true });
</script>

<template>
  <div v-if="waiting.length || mine.length" class="space-y-4">
    <section v-if="waiting.length" class="ios-card p-4 space-y-3" aria-labelledby="questions-waiting" data-question-section data-testid="questions-waiting">
      <div class="flex flex-wrap items-center gap-2">
        <h2 id="questions-waiting" tabindex="-1" class="type-card t-text">Waiting for you</h2>
        <span class="type-meta t-text-muted tabular-nums">{{ waiting.length }}</span>
      </div>
      <div class="divide-y">
        <PastBooksQuestionCard v-for="q in waiting" :key="q.id" :store="store" :question="q" :org-id="orgId" :can-grant="canGrant" />
      </div>
    </section>

    <template v-if="mine.length">
      <AppButton variant="link" size="sm" class="h-auto p-0" :aria-expanded="shown" data-testid="questions-earlier-toggle" @click="shown = !shown">Your Earlier Questions · {{ mine.length }}</AppButton>
      <section v-if="shown" class="ios-card p-4 space-y-3" aria-labelledby="questions-earlier" data-question-section data-testid="questions-earlier">
        <h2 id="questions-earlier" tabindex="-1" class="type-card t-text">Your earlier questions</h2>
        <div class="divide-y">
          <PastBooksQuestionCard v-for="q in mine" :key="q.id" :store="store" :question="q" :org-id="orgId" />
        </div>
      </section>
    </template>
  </div>
</template>
