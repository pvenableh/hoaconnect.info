<script setup lang="ts">
/**
 * The questions under one option (docs/spec-decision-track.md, slice 4): the
 * answered ones for everyone, the caller's own waiting one, and for whoever
 * runs decisions every one waiting with a place to answer. Which of them the
 * caller gets is the server's answer; bodies arrive sanitized.
 */
import { toast } from "vue-sonner";
import { MAX_QUESTION_LENGTH, questionHtml, type OptionQuestion } from "#core/shared/decisions/questions";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  pollId: string;
  optionKey: string;
  optionLabel: string;
  questions: readonly OptionQuestion[];
  /** May ask: the decision still takes questions. */
  canAsk: boolean;
  /** Runs decisions. */
  canAnswer: boolean;
}>();
const emit = defineEmits<{ (e: "changed"): void }>();

const { postOptionQuestion } = usePolls();
const { announce } = useNotifyEvent();

/** The box that is open: "ask", a question's id, or none. */
const open = ref<string | null>(null);
const text = ref("");
const saving = useSaving();
const root = ref<HTMLElement | null>(null);
/** Open a box and put the cursor in it. */
async function write(which: string) {
  open.value = which;
  text.value = "";
  await nextTick();
  root.value?.querySelector("textarea")?.focus();
}

async function send() {
  const to = open.value;
  if (!to || !text.value.trim() || saving.active.value) return;
  await saving.run("send", async () => {
    try {
      const { comment } = await postOptionQuestion(props.pollId, {
        body: questionHtml(text.value),
        optionId: props.optionKey,
        ...(to === "ask" ? {} : { parentComment: to }),
      });
      announce("hoa_comments", comment?.id);
      open.value = null;
      toast.success(to === "ask" ? "Question sent. It shows to everyone once it is answered." : "Answer posted");
      emit("changed");
    } catch (e: any) {
      toast.error(failureReason(e, "That could not be saved. Try again."));
    }
  });
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const byline = (p: { by: string | null; at: string | null }) => [p.by, day(p.at)].filter(Boolean).join(", ");
</script>

<template>
  <div v-if="questions.length || canAsk" ref="root" class="border-t t-border pt-3 space-y-3" :data-questions="optionKey">
    <ul v-if="questions.length" class="space-y-3" :aria-label="`Questions about ${optionLabel}`">
      <li v-for="q in questions" :key="q.id" class="text-sm space-y-1">
        <!-- body is sanitized on write and again on read (core/shared/decisions/questions.ts) -->
        <div class="t-text font-medium" v-html="q.body" />
        <p class="text-xs t-text-muted">
          Asked by {{ byline(q) || "a member" }}<template v-if="!q.answers.length"> · Waiting for an answer</template>
        </p>
        <div v-for="a in q.answers" :key="a.id" class="pl-3 border-l-2 t-border">
          <div class="t-text-secondary" v-html="a.body" />
          <p class="text-xs t-text-muted">Answered by {{ byline(a) || "the board" }}</p>
        </div>
        <AppButton v-if="canAnswer && open !== q.id" type="button" variant="outline" size="sm" :data-testid="`answer-${q.id}`" @click="write(q.id)">
          {{ q.answers.length ? "Add to the answer" : "Answer" }}
        </AppButton>
        <form v-if="open === q.id" class="space-y-2" @submit.prevent="send">
          <AppTextarea v-model="text" :rows="3" :maxlength="MAX_QUESTION_LENGTH" aria-label="Your answer" />
          <div class="flex gap-2">
            <AppButton type="submit" size="sm" :saving="saving.is('send')" :disabled="!text.trim()">Post answer</AppButton>
            <AppButton type="button" variant="ghost" size="sm" @click="open = null">Cancel</AppButton>
          </div>
        </form>
      </li>
    </ul>

    <template v-if="canAsk">
      <AppButton v-if="open !== 'ask'" type="button" variant="ghost" size="sm" data-testid="ask-question" @click="write('ask')">
        <Icon name="lucide:message-circle-question" class="size-4 mr-1.5" />
        Ask about this option
      </AppButton>
      <form v-else class="space-y-2" @submit.prevent="send">
        <AppTextarea v-model="text" :rows="3" :maxlength="MAX_QUESTION_LENGTH" :aria-label="`Your question about ${optionLabel}`" />
        <p class="text-xs t-text-muted">Whoever runs this decision answers. Your name shows with the question.</p>
        <div class="flex gap-2">
          <AppButton type="submit" size="sm" :saving="saving.is('send')" :disabled="!text.trim()">Send question</AppButton>
          <AppButton type="button" variant="ghost" size="sm" @click="open = null">Cancel</AppButton>
        </div>
      </form>
    </template>
  </div>
</template>
