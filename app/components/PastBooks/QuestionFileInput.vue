<!--
  QuestionFileInput — one photo or PDF on a question or its answer
  (docs/spec-past-books.md §14.5): the control, words and limits of Something
  Looks Wrong. The file is held by whoever uses this, so a refusal, or the card
  being drawn again, never loses it.
-->
<script setup lang="ts">
import { fileProblem, QUESTION_FILE_ACCEPT } from "./open-questions";

const props = defineProps<{
  modelValue: File | null;
  /** A file is attached now: a chosen one takes its place. */
  replaces?: boolean;
  /** Who else will open it. */
  note?: string;
}>();
const emit = defineEmits<{ "update:modelValue": [file: File | null] }>();

const input = ref<HTMLInputElement | null>(null);
const id = useId();
const problem = computed(() => (props.modelValue ? fileProblem(props.modelValue) : ""));

function choose(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  emit("update:modelValue", file ? markRaw(file) : null);
}
function remove() {
  if (input.value) input.value.value = "";
  emit("update:modelValue", null);
}
</script>

<template>
  <div class="space-y-1 pt-2">
    <Label :for="id" class="block">A photo of a check or a bank confirmation (optional)</Label>
    <input :id="id" ref="input" type="file" :accept="QUESTION_FILE_ACCEPT" class="text-sm min-h-[44px] max-w-full py-2.5" data-testid="question-file" @change="choose">
    <p v-if="modelValue" class="text-xs t-text-muted break-words" data-testid="question-file-chosen">
      Chosen: {{ modelValue.name }}<template v-if="replaces && !problem">. It replaces the file attached now.</template>
      <AppButton type="button" variant="link" size="sm" class="ml-2 h-auto p-0 min-h-[44px] sm:min-h-0" @click="remove">Remove File</AppButton>
    </p>
    <p v-if="note" class="text-xs t-text-muted" data-testid="question-file-note">{{ note }}</p>
    <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>
  </div>
</template>
