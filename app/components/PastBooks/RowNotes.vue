<!--
  RowNotes — the notes on one past bank row (docs/spec-past-books.md §15
  PB.11), oldest first, and a box to add one. A note changes no figure; a past
  books helper's note is marked and logged under their name. The questions about
  the row show above them, closed ones too, newest first (§14.5).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate } from "~/components/Bank/bank";
import { MAX_ROW_NOTE } from "#core/shared/bank/past-helpers";
import type { PastRow, RowNote } from "./past-years";
import { questionsOfRow } from "./open-questions";
import type { OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{ orgId: string; row: PastRow; store?: OpenQuestionsStore; canGrant?: boolean }>();
const emit = defineEmits<{ added: [note: RowNote]; close: [] }>();

const text = ref("");
/** Opened to write one. */
const form = ref<HTMLElement | null>(null);
onMounted(() => form.value?.querySelector<HTMLElement>("textarea")?.focus());
const saving = useSaving();
const error = ref("");
const id = useId();
const questions = computed(() => (props.store?.answer?.ready ? questionsOfRow(props.store.answer.questions, props.row.id) : []));

async function add() {
  const note = text.value.trim();
  if (!note) return;
  await saving.run(async () => {
    error.value = "";
    try {
      const r = await $fetch<{ note: RowNote }>(`/api/org/past-books/rows/${encodeURIComponent(props.row.id)}/notes`, { method: "POST", body: { orgId: props.orgId, note } });
      emit("added", r.note);
      text.value = "";
      toast.success("Note added");
    } catch (e) {
      error.value = errorOf(e);
    }
  });
}
</script>

<template>
  <div class="space-y-3" data-testid="row-notes-panel">
    <template v-if="store && questions.length">
      <div data-question-section data-testid="row-questions">
        <p class="type-micro t-text-muted">Questions</p>
        <div class="divide-y">
          <PastBooksQuestionCard v-for="q in questions" :key="q.id" compact :store="store" :question="q" :org-id="orgId" :can-grant="canGrant" />
        </div>
      </div>
      <p class="type-micro t-text-muted">Notes</p>
    </template>
    <ul v-if="row.notes?.length" class="space-y-2 text-sm">
      <li v-for="n in row.notes" :key="n.id" class="space-y-0.5">
        <p class="t-text whitespace-pre-line">{{ n.note }}</p>
        <p class="text-xs t-text-muted">{{ n.author }}<template v-if="n.byHelper"> · helper</template><template v-if="n.at"> · {{ fdate(n.at.slice(0, 10)) }}</template></p>
      </li>
    </ul>
    <!-- allow-bare-empty: a line above the note box under one row, not a page collection -->
    <p v-else class="text-sm t-text-muted">No notes yet.</p>
    <div ref="form">
    <form :ref="saving.root" class="space-y-2" @submit.prevent="add">
      <Label :for="`note-${id}`">Add a note</Label>
      <AppTextarea :id="`note-${id}`" v-model="text" rows="2" :maxlength="MAX_ROW_NOTE" placeholder="What you remember about this payment" data-testid="row-note-text" />
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="ghost" size="sm" @click="emit('close')">Close</AppButton>
        <AppButton type="submit" size="sm" class="min-h-11 sm:min-h-0" :saving="saving.is()" :disabled="!text.trim()" data-testid="row-note-add">Add Note</AppButton>
      </div>
    </form>
    </div>
  </div>
</template>
