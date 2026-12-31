<!--
  QuestionList — "Open questions": every question and who it waits for
  (docs/spec-past-books.md §14.5). Never shown to a helper.
-->
<script setup lang="ts">
import { groupQuestions } from "./open-questions";
import type { OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{ store: OpenQuestionsStore; orgId: string; canGrant?: boolean }>();
/** One object for the life of the screen; writing to it is how it is used. */
const { store } = props;

const showClosed = ref(false);
/** A linked question that is closed needs the switch on. */
watch(() => store.linked, (id) => {
  if (id && store.byId(id)?.state === "closed") showClosed.value = true;
}, { immediate: true });
const questions = computed(() => store.answer?.questions ?? []);
const canAsk = computed(() => !!store.answer?.canAsk);
const closed = computed(() => questions.value.filter((q) => q.state === "closed").length);
const openCount = computed(() => questions.value.length - closed.value);
const groups = computed(() => groupQuestions(questions.value, showClosed.value));
const id = useId();
const heading = ref<HTMLElement | null>(null);
/** Opening moves focus to the heading. */
onMounted(() => heading.value?.focus());
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" :aria-labelledby="`${id}-title`" data-question-section data-testid="questions-list">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 space-y-1">
        <h2 :id="`${id}-title`" ref="heading" tabindex="-1" class="type-card t-text">Open questions</h2>
        <p class="text-sm t-text-muted">Questions about the old finances, and who each one waits for. They never show on owners' pages.</p>
      </div>
      <AppButton v-if="canAsk" size="sm" class="min-h-11 sm:min-h-0" data-testid="ask-question" @click="store.asking = 'new'">Ask a Question</AppButton>
    </div>

    <AppEmptyState
      v-if="!openCount"
      icon="lucide:message-circle-question"
      title="No open questions"
      :description="canAsk ? 'Ask someone who knows the old books, such as a former treasurer.' : 'Questions the board asks about the old finances show here.'"
      size="sm"
    />

    <div v-for="g in groups" :key="g.key" data-testid="questions-group">
      <h3 class="type-micro">{{ g.label }} · {{ g.questions.length }}</h3>
      <div class="divide-y">
        <PastBooksQuestionCard v-for="q in g.questions" :key="q.id" :store="store" :question="q" :org-id="orgId" :can-grant="canGrant" />
      </div>
    </div>

    <div v-if="closed" class="flex items-center justify-between gap-3 pt-2">
      <Label :for="`${id}-closed`">Show closed questions</Label>
      <AppSwitch :id="`${id}-closed`" v-model="showClosed" data-testid="questions-closed-switch" />
    </div>
  </section>
</template>
