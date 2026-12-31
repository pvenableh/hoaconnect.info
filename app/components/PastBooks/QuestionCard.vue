<!--
  QuestionCard — one question about past finances, with its buttons and the
  forms they open (docs/spec-past-books.md §14.5). The same card in "Waiting for
  you" and "Open questions". What is typed lives in the store, so closing a
  section or rereading loses nothing, and a refusal keeps the words.
-->
<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { toast } from "vue-sonner";
import { MAX_ANSWER, MAX_CLOSED_NOTE } from "#core/shared/bank/open-questions";
import { accountLabel, errorOf } from "~/components/Bank/bank";
import { rowsCsvUrl } from "./past-books";
import {
  accessLine, accessLost, addedByLine, answeredLine, askedLine, closedLine, fileHref, fileProblem, followsLine, sendQuestionFile, shortDay, statementLine,
  type CardForm, type OpenQuestion,
} from "./open-questions";
import { useAskable, type OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{
  store: OpenQuestionsStore;
  question: OpenQuestion;
  orgId: string;
  /** Who may give helpers access (`years.canGrant`). */
  canGrant?: boolean;
  /** In a row's Notes panel: who was asked is said, the rows are not. */
  compact?: boolean;
}>();
/** One object for the life of the screen; writing to it is how it is used. */
const { store } = props;

const { confirm } = useConfirm();
const saving = useSaving();
const people = useAskable(() => props.orgId);

const q = computed(() => props.question);
const canAsk = computed(() => !!store.answer?.canAsk);
const first = computed(() => (q.value.follows ? store.byId(q.value.follows) : null));
const name = computed(() => q.value.askedFor.name);
const form = computed(() => store.open[q.value.id] ?? null);
const lost = computed(() => accessLost(q.value));
const card = ref<HTMLElement | null>(null);
const field = ref<HTMLElement | null>(null);
/** The `data-action` of the button that opened the form, for Cancel. */
let opener = "";

// ── Long words ──────────────────────────────────────────────────────────────

const words = ref<HTMLElement | null>(null);
const answerWords = ref<HTMLElement | null>(null);
const shown = reactive({ question: false, answer: false, rows: false });
const long = reactive({ question: false, answer: false });
/** Whether six lines cut the text off; measured while it is clamped. */
function measure() {
  for (const [key, el] of [["question", words.value], ["answer", answerWords.value]] as const) {
    if (el && !shown[key]) long[key] = el.scrollHeight > el.clientHeight + 1;
  }
}
useResizeObserver(words, measure);
useResizeObserver(answerWords, measure);

const rows = computed(() => (props.compact ? [] : shown.rows ? q.value.rows : q.value.rows.slice(0, 3)));
/** Rows still here to be shown in the list. */
const seeable = computed(() => (props.compact ? 0 : q.value.rows.filter((r) => r.status === "here").length));
const accountText = computed(() => [q.value.year != null ? `About ${q.value.year}` : q.value.account ? "About" : "", q.value.account ? accountLabel(q.value.account) : ""]
  .filter(Boolean).join(q.value.year != null ? " · " : " "));

// ── Forms ───────────────────────────────────────────────────────────────────

const draftKey = computed(() => `${q.value.id}:${form.value}`);
const initial = computed(() => (form.value === "answer" || form.value === "write" ? (q.value.answer ?? "") : ""));
const value = computed({
  get: () => (store.drafts[draftKey.value] as string | undefined) ?? initial.value,
  set: (v: string) => (store.drafts[draftKey.value] = v),
});
const changing = computed(() => (form.value === "answer" || form.value === "write") && q.value.state === "answered");
const withFile = computed(() => form.value === "answer" || form.value === "write");
const file = computed({
  get: () => store.files[draftKey.value] ?? null,
  set: (f: File | null) => (f ? (store.files[draftKey.value] = f) : delete store.files[draftKey.value]),
});
/** The person asked, replacing a written-down answer with their own. */
const takingOver = computed(() => form.value === "answer" && q.value.writtenDown);
/** A chosen file replaces the one there, so it is not also marked to go. */
const removing = computed({
  get: () => !!store.removals[draftKey.value] && !file.value && !!q.value.hasAnswerFile,
  set: (on: boolean) => (on ? (store.removals[draftKey.value] = true) : delete store.removals[draftKey.value]),
});
/** Only the file is left to do: the words as saved, and a file to try again. */
const fileOnly = computed(() => !!store.fileFailed[q.value.id] && value.value.trim() === (q.value.answer ?? "").trim());
/** Who is being passed to will open the question's file. */
const passNote = computed(() => (form.value === "pass" && q.value.hasFile && value.value && people.groups ? `${people.nameOf(value.value)} will be able to open the file on this question.` : ""));
const max = computed(() => (form.value === "close" ? MAX_CLOSED_NOTE : MAX_ANSWER));
const left = computed(() => max.value - value.value.length);
const blocked = computed(() => {
  const text = value.value.trim();
  if (form.value === "pass") return !text;
  if (form.value === "close") return q.value.state === "open" && !text;
  if (withFile.value && file.value && fileProblem(file.value)) return true;
  return !text || (changing.value && text === (q.value.answer ?? "").trim() && !file.value && !removing.value);
});
const copy = computed(() => {
  if (form.value === "answer") {
    return { label: "Your answer", placeholder: "What you remember, even if you are not sure", line: "The board, admins and the bookkeeper can read it. You can change it until the question is closed.", save: "Save Answer" };
  }
  if (form.value === "write") {
    return { label: `What ${name.value} said`, placeholder: "What they told you, by phone or in person", line: `It shows as written down by you, for ${name.value}.`, save: "Save Answer" };
  }
  if (form.value === "pass") return { label: "Who to ask instead", placeholder: "", line: `It will no longer wait for ${name.value}.`, save: "Ask This Person" };
  const answered = q.value.state === "answered";
  return {
    label: answered ? "Closing note (optional)" : "Why close it without an answer?",
    placeholder: answered ? "" : "We found the invoice",
    line: `${name.value} can read this note. A closed question is kept, but does not open again.`,
    save: "Close Question",
  };
});

function focusField() {
  const el = field.value;
  (el?.matches("textarea, select") ? el : el?.querySelector<HTMLElement>("textarea, select"))?.focus();
}

async function openForm(kind: CardForm, action: string) {
  opener = action;
  store.open[q.value.id] = kind;
  delete store.messages[q.value.id];
  // The list of people is disabled until it is read, and takes focus only then.
  if (kind === "pass") await people.load();
  await nextTick();
  focusField();
}
onMounted(() => {
  if (form.value === "pass") void people.load();
});
// Someone just given access is chosen, but not in the list read before.
watch(() => store.drafts[`${q.value.id}:pass`], (memberId) => {
  if (typeof memberId === "string" && memberId && people.groups && !people.has(memberId)) void people.load();
});

async function cancel() {
  if (saving.active.value) return;
  const typed = form.value !== "pass" && ((!!value.value.trim() && value.value !== initial.value) || (!!file.value && !fileOnly.value) || removing.value);
  if (typed && !(await confirm({ title: "Discard what you typed?", confirmLabel: "Discard", cancelLabel: "Keep Writing" }))) return;
  store.closeForm(q.value.id);
  await nextTick();
  card.value?.querySelector<HTMLElement>(`[data-action="${opener}"]`)?.focus();
}

/** Where focus goes once saved: these words, else the next card's, else the heading. */
function focusPlan() {
  const el = card.value;
  const section = el?.closest<HTMLElement>("[data-question-section]") ?? null;
  const at = section && el ? [...section.querySelectorAll("[data-question-card]")].indexOf(el) : -1;
  const id = q.value.id;
  return async () => {
    await nextTick();
    const live = section?.isConnected ? section : null;
    const cards = live ? [...live.querySelectorAll<HTMLElement>("[data-question-card]")] : [];
    const target = cards.find((c) => c.dataset.questionCard === id) ?? cards[Math.min(Math.max(at, 0), cards.length - 1)];
    let to = target?.querySelector<HTMLElement>("[data-question-words]") ?? live?.querySelector<HTMLElement>("h2");
    if (!to) {
      to = document.querySelector<HTMLElement>("h1");
      to?.setAttribute("tabindex", "-1");
    }
    to?.focus();
  };
}

async function save() {
  const kind = form.value;
  if (!kind || blocked.value) return;
  await saving.run(async () => {
    const was = q.value;
    const sent = value.value.trim();
    const after = focusPlan();
    const [route, body, done] =
      kind === "pass"
        ? (["pass", { askedMemberId: sent }, `Now waiting for ${people.nameOf(sent)}`] as const)
        : kind === "close"
          ? (["close", { note: sent }, "Question closed"] as const)
          : (["answer", { answer: sent, ...(removing.value ? { removeFile: true } : {}) }, kind === "write" && was.state === "open" ? "Answer written down" : "Answer saved"] as const);
    const store = props.store;
    const chosen = withFile.value ? file.value : null;
    const only = !!chosen && fileOnly.value;
    store.busy.add(was.id);
    delete store.messages[was.id];
    let question: OpenQuestion | null;
    try {
      // The words first. A file that failed last time goes alone: they are saved.
      question = only
        ? was
        : (
            await $fetch<{ question: OpenQuestion | null }>(`/api/org/past-books/questions/${encodeURIComponent(was.id)}/${route}`, {
              method: "POST",
              body: { orgId: props.orgId, ...body, seen: was.version },
            })
          ).question;
    } catch (e) {
      store.busy.delete(was.id);
      store.refused(was.id, kind, e, was);
      return;
    }
    if (chosen && question) {
      try {
        question = await sendQuestionFile(props.orgId, was.id, "answer", chosen, question.version);
      } catch (e) {
        fileFailed(was.id, kind, sent, (e as { data?: { data?: { question?: OpenQuestion } } })?.data?.data?.question ?? question, e);
        return;
      }
    }
    store.closeForm(was.id);
    store.busy.delete(was.id);
    toast.success(done);
    store.replace(question);
    await store.load();
    await after();
  });
}

/** The words stand; the form stays with the chosen file, to try it again. */
function fileFailed(id: string, kind: CardForm, sent: string, question: OpenQuestion | null, error: unknown) {
  store.fileFailed[id] = true;
  store.drafts[`${id}:${kind}`] = sent;
  store.messages[id] = `Your answer is saved. The file was not attached. ${errorOf(error)}`;
  store.busy.delete(id);
  store.replace(question);
  void store.load();
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    void cancel();
  } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void save();
  }
}

const tall = "min-h-11 sm:min-h-0";
const fileLink = "inline-flex items-center min-h-[44px] sm:min-h-0 text-sm t-text-accent hover:underline";
const clamp = "line-clamp-6";
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
const id = useId();
</script>

<template>
  <article ref="card" class="max-w-2xl py-3 space-y-2" :data-question-card="question.id">
    <p
      ref="words"
      class="text-sm font-medium t-text whitespace-pre-line break-words focus-visible:outline-2"
      :class="shown.question ? '' : clamp"
      tabindex="-1"
      data-question-words
    >{{ q.question }}</p>
    <AppButton v-if="long.question" variant="link" size="sm" class="h-auto p-0" :aria-expanded="shown.question" @click="shown.question = !shown.question">{{ shown.question ? "Show Less" : "Show All" }}</AppButton>
    <p v-if="q.hasFile">
      <a :href="fileHref(orgId, q.id, 'question')" target="_blank" rel="noopener" :class="fileLink" data-testid="question-file-link" aria-label="Open the file on this question">Open the File</a>
    </p>
    <p class="text-xs t-text-muted" data-testid="question-asked">{{ askedLine(q, new Date(), compact) }}</p>

    <div v-if="q.year != null || q.account || q.statement || rows.length" class="space-y-0.5 text-sm t-text-muted tabular-nums" data-testid="question-about">
      <p v-if="q.year != null || q.account">{{ accountText }}</p>
      <p v-if="q.statement">
        {{ statementLine(q.statement) }}<template v-if="q.statement.removed">. It was removed.</template>
        <a v-else-if="q.statement.accountId" :href="rowsCsvUrl(orgId, q.statement.accountId, { statement: q.statement.id })" download class="ml-2 t-text-accent hover:underline">Download CSV</a>
      </p>
      <p v-for="(r, i) in rows" :key="i" class="break-words">
        {{ r.text ?? r.note }}
        <span v-if="r.status === 'removed' && r.text" class="block">This row was removed with its statement.</span>
      </p>
      <AppButton v-if="!compact && q.rows.length > 3 && !shown.rows" variant="link" size="sm" class="h-auto p-0" @click="shown.rows = true">Show All {{ q.rows.length }} Rows</AppButton>
    </div>

    <p v-if="first" class="text-sm t-text-muted break-words">{{ followsLine(first) }}</p>

    <div v-if="q.answer" class="border-l-2 pl-3 space-y-0.5" data-testid="question-answer">
      <p class="text-xs t-text-muted">{{ answeredLine(q) }}</p>
      <p ref="answerWords" class="text-sm t-text whitespace-pre-line break-words" :class="shown.answer ? '' : clamp">{{ q.answer }}</p>
      <AppButton v-if="long.answer" variant="link" size="sm" class="h-auto p-0" :aria-expanded="shown.answer" @click="shown.answer = !shown.answer">{{ shown.answer ? "Show Less" : "Show All" }}</AppButton>
      <p v-if="q.hasAnswerFile">
        <a :href="fileHref(orgId, q.id, 'answer')" target="_blank" rel="noopener" :class="fileLink" data-testid="answer-file-link" aria-label="Open the file on this answer">Open the File</a>
        <span v-if="addedByLine(q)" class="ml-2 text-xs t-text-muted" data-testid="answer-file-by">{{ addedByLine(q) }}</span>
      </p>
    </div>

    <div v-if="q.state === 'closed'" class="text-xs t-text-muted" data-testid="question-closed">
      <p>{{ closedLine(q) }}</p>
      <p v-if="q.closedNote" class="text-sm whitespace-pre-line break-words">{{ q.closedNote }}</p>
    </div>

    <div v-if="lost" class="space-y-1" data-testid="question-access">
      <p class="text-sm text-warning">{{ accessLine(q) }}</p>
      <div v-if="!form" class="flex flex-wrap gap-2">
        <AppButton v-if="canGrant && q.askedFor.memberId" size="sm" variant="outline" :class="tall" data-action="access" @click="store.giveAccess(q)">Give Access Again</AppButton>
        <AppButton v-if="q.can.pass" size="sm" variant="ghost" :class="tall" data-action="pass-access" @click="openForm('pass', 'pass-access')">Ask Someone Else</AppButton>
      </div>
    </div>

    <div v-if="!form" class="flex flex-wrap gap-2" data-testid="question-buttons">
      <AppButton v-if="q.can.answer && q.state === 'open'" size="sm" :class="tall" data-action="answer" @click="openForm('answer', 'answer')">Answer</AppButton>
      <AppButton v-if="q.can.answer && q.state === 'answered'" size="sm" variant="outline" :class="tall" data-action="change" @click="openForm('answer', 'change')">Change My Answer</AppButton>
      <AppButton v-if="q.can.close && q.state === 'answered'" size="sm" :class="tall" data-action="close" @click="openForm('close', 'close')">Close Question</AppButton>
      <AppButton v-if="q.can.writeDown && q.state === 'open'" size="sm" variant="outline" :class="tall" data-action="write" @click="openForm('write', 'write')">Write Down an Answer</AppButton>
      <AppButton v-if="q.can.writeDown && q.state === 'answered'" size="sm" variant="outline" :class="tall" data-action="rewrite" @click="openForm('write', 'rewrite')">Change the Answer</AppButton>
      <AppButton v-if="canAsk && q.state !== 'open'" size="sm" variant="ghost" :class="tall" data-action="follow" @click="store.asking = `follow:${q.id}`">Ask a Follow-up</AppButton>
      <AppButton v-if="q.can.pass && !lost" size="sm" variant="ghost" :class="tall" data-action="pass" @click="openForm('pass', 'pass')">Ask Someone Else</AppButton>
      <AppButton v-if="q.can.close && q.state === 'open'" size="sm" variant="ghost" :class="tall" data-action="close-open" @click="openForm('close', 'close-open')">Close Question</AppButton>
      <AppButton v-if="seeable" size="sm" variant="ghost" :class="tall" data-action="see" @click="store.seeing = q">{{ seeable === 1 ? "See the Row" : `See the ${seeable} Rows` }}</AppButton>
    </div>

    <form v-else :ref="saving.root" class="max-w-2xl space-y-1" data-testid="question-form" :data-form="form" @submit.prevent="save" @keydown="onKeydown">
      <Label :for="`${id}-field`">{{ copy.label }}</Label>
      <div ref="field">
        <template v-if="form === 'pass'">
          <p v-if="people.failed" class="text-sm text-destructive" role="alert">The list of people could not be loaded. <AppButton variant="link" size="sm" class="h-auto p-0" @click="people.load">Try Again</AppButton></p>
          <select v-else :id="`${id}-field`" v-model="value" :class="selectClass" :disabled="!people.groups" data-testid="question-people">
            <option value="">{{ people.groups ? "Choose a person" : "Loading people…" }}</option>
            <optgroup v-for="g in people.groups ?? []" :key="g.key" :label="g.label">
              <option v-for="p in g.people" :key="p.memberId" :value="p.memberId">{{ p.name }}{{ p.until ? ` · until ${shortDay(p.until)}` : "" }}</option>
            </optgroup>
          </select>
          <AppButton v-if="canGrant" variant="link" size="sm" class="h-auto p-0" data-testid="give-first" @click="store.giveFirst({ pass: q.id })">Not listed? Give Them Access First</AppButton>
        </template>
        <AppTextarea v-else :id="`${id}-field`" v-model="value" :rows="form === 'close' ? 2 : 4" :maxlength="max" :placeholder="changing ? undefined : copy.placeholder" />
      </div>
      <p class="text-xs t-text-muted">{{ copy.line }}<template v-if="form !== 'pass' && left <= 200"> {{ left }} characters left</template></p>
      <div v-if="withFile && q.hasAnswerFile" class="pt-2 text-sm t-text break-words" data-testid="answer-file-attached">
        <template v-if="removing">
          <span class="t-text-muted">{{ q.answerFile?.name ?? "The file" }} will be removed when you save.</span>
          <AppButton type="button" variant="link" size="sm" class="ml-2 h-auto p-0 min-h-[44px] sm:min-h-0" data-testid="answer-file-keep" @click="removing = false">Undo</AppButton>
        </template>
        <template v-else>
          <span>{{ q.answerFile?.name ?? "The file" }}</span>
          <AppButton v-if="!file" type="button" variant="link" size="sm" class="ml-2 h-auto p-0 min-h-[44px] sm:min-h-0" data-testid="answer-file-remove" :aria-label="`Remove ${q.answerFile?.name ?? 'the file'}`" @click="removing = true">Remove</AppButton>
          <span v-if="addedByLine(q, takingOver)" class="block text-xs t-text-muted">{{ addedByLine(q, takingOver) }}</span>
        </template>
      </div>
      <PastBooksQuestionFileInput v-if="withFile" v-model="file" :replaces="q.hasAnswerFile" />
      <p v-if="passNote" class="text-xs t-text-muted">{{ passNote }}</p>
      <p v-if="store.messages[q.id]" class="text-sm text-destructive" role="alert">{{ store.messages[q.id] }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" size="sm" variant="ghost" :class="tall" data-testid="question-cancel" @click="cancel">{{ store.fileFailed[q.id] ? "Close Without the File" : "Cancel" }}</AppButton>
        <AppButton type="submit" size="sm" :class="tall" :saving="saving.is()" :disabled="blocked" data-testid="question-save">{{ fileOnly ? "Try the File Again" : copy.save }}</AppButton>
      </div>
    </form>
  </article>
</template>
