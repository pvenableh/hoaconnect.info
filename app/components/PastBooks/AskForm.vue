<!--
  AskForm — Ask a Question, and a follow-up (docs/spec-past-books.md §14.5). A
  sheet on a phone, a dialog on the desk. The draft stays in the store until it
  is asked or cancelled, so closing the sheet, or giving someone access first,
  loses nothing.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { MAX_QUESTION } from "#core/shared/bank/open-questions";
import { accountLabel, errorOf, fdate } from "~/components/Bank/bank";
import type { PastAccount } from "./past-books";
import { answeredLine, fileProblem, sendQuestionFile, shortDay, type AskDraft, type OpenQuestion } from "./open-questions";
import { useAskable, type OpenQuestionsStore } from "./use-open-questions";

const props = defineProps<{
  store: OpenQuestionsStore;
  orgId: string;
  /** The years Past Years has. */
  years: number[];
  /** Accounts with their statements, for those who may upload. */
  pastAccounts?: PastAccount[] | null;
  /** The shown year's accounts, when there are no `pastAccounts`. */
  yearAccounts?: Array<{ id: string; name: string | null; mask: string | null }>;
  canGrant?: boolean;
}>();
/** One object for the life of the screen; writing to it is how it is used. */
const { store } = props;

const emit = defineEmits<{ asked: [rowIds: string[]] }>();

const saving = useSaving();
const { confirm } = useConfirm();
const people = useAskable(() => props.orgId);

const key = computed(() => store.asking);
const followsId = computed(() => (key.value?.startsWith("follow:") ? key.value.slice(7) : null));
const first = computed(() => (followsId.value ? store.byId(followsId.value) : null));
const draft = computed(() => (key.value ? (store.drafts[key.value] as AskDraft | undefined) : undefined));
const failed = ref("");

watch(
  key,
  (now) => {
    if (!now) return;
    failed.value = "";
    if (!store.drafts[now]) {
      store.drafts[now] = { question: "", memberId: first.value?.askedFor.memberId ?? "", year: "", accountId: "", statementId: "" };
    }
    void people.load().then(() => {
      // Someone who is no longer in the list is not chosen.
      const d = draft.value;
      if (people.groups && d?.memberId && !people.has(d.memberId)) d.memberId = "";
    });
  },
  { immediate: true },
);

const accounts = computed(() => props.pastAccounts ?? props.yearAccounts ?? []);
const statements = computed(() =>
  (props.pastAccounts?.find((a) => a.id === draft.value?.accountId)?.imports ?? []).filter((i) => i.state === "imported"),
);
const period = (from: string | null, to: string | null) => `${fdate(from)} to ${fdate(to)}`;

const fromRows = computed(() => draft.value?.rows);
/** The question is in; only its file is left to attach. */
const saved = computed(() => draft.value?.saved);
const badFile = computed(() => !!draft.value?.file && !!fileProblem(draft.value.file));
const fileNote = computed(() => (draft.value?.memberId && people.groups ? `${people.nameOf(draft.value.memberId)} will be able to open this file.` : ""));
const title = computed(() => {
  if (saved.value) return "Attach the file";
  const n = fromRows.value?.length;
  if (n) return `Ask about ${n} ${n === 1 ? "row" : "rows"}`;
  return followsId.value ? "Ask a follow-up" : "Ask a question";
});
const ready = computed(() =>
  saved.value ? !!draft.value?.file && !badFile.value : !!draft.value?.memberId && !!draft.value.question.trim() && !badFile.value,
);

function close() {
  store.asking = null;
}

async function cancel() {
  const k = key.value;
  if (!k) return;
  if (!saved.value && draft.value?.question.trim() && !(await confirm({ title: "Discard what you typed?", confirmLabel: "Discard", cancelLabel: "Keep Writing" }))) return;
  close();
  delete store.drafts[k];
}

/** What a follow-up carries over: the first question's year, account and statement. */
const carried = (q: OpenQuestion) => ({
  follows: q.id,
  year: q.year,
  accountId: q.account?.id ?? null,
  statementId: q.statement && !q.statement.removed ? q.statement.id : null,
});

/** The question stands whatever happens here: a refusal keeps the sheet and the chosen file. */
async function attach(k: string, d: AskDraft) {
  try {
    const question = await sendQuestionFile(props.orgId, d.saved!.id, "question", d.file!, d.saved!.version);
    toast.success("File attached");
    close();
    delete store.drafts[k];
    store.replace(question);
  } catch (e) {
    const now = (e as { data?: { data?: { question?: OpenQuestion } } })?.data?.data?.question;
    if (now) {
      d.saved = { id: now.id, version: now.version };
      store.replace(now);
    }
    failed.value = errorOf(e);
  }
}

async function ask() {
  const k = key.value;
  const d = draft.value;
  if (!k || !d || !ready.value) return;
  await saving.run(async () => {
    failed.value = "";
    if (d.saved) {
      await attach(k, d);
      await store.load();
      return;
    }
    const rowIds = d.rows?.map((r) => r.id);
    const about = first.value
      ? carried(first.value)
      : rowIds
        ? { rowIds }
        : { year: d.year ? Number(d.year) : null, accountId: d.accountId || null, statementId: d.statementId || null };
    try {
      const r = await $fetch<{ question: OpenQuestion | null }>("/api/org/past-books/questions", {
        method: "POST",
        body: { orgId: props.orgId, question: d.question.trim(), askedMemberId: d.memberId, ...about },
      });
      toast.success(`Question saved. ${people.nameOf(d.memberId)} sees it in Past Years.`);
      store.replace(r.question);
      if (rowIds) emit("asked", rowIds);
      if (d.file && r.question) {
        d.saved = { id: r.question.id, version: r.question.version };
        await attach(k, d);
      } else {
        close();
        delete store.drafts[k];
      }
      await store.load();
    } catch (e) {
      failed.value = errorOf(e);
    }
  });
}

const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
const id = useId();
</script>

<template>
  <AppBottomSheet :open="!!key" :title="title" :detents="['large']" :confirm-discard="false" @update:open="(v: boolean) => !v && close()">
    <form v-if="draft && saved" :ref="saving.root" class="space-y-4" data-testid="ask-file-again" @submit.prevent="ask">
      <p class="text-sm t-text">The question is saved, and {{ people.nameOf(draft.memberId) }} can see it. The file is not attached yet.</p>
      <p class="text-sm t-text-muted line-clamp-6 whitespace-pre-line break-words border-l-2 pl-3">{{ draft.question }}</p>
      <PastBooksQuestionFileInput :model-value="draft.file ?? null" :note="fileNote" @update:model-value="(f: File | null) => (draft!.file = f)" />
      <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }}</p>
    </form>
    <form v-else-if="draft" :ref="saving.root" class="space-y-4" data-testid="ask-form" @submit.prevent="ask">
      <div v-if="first" class="border-l-2 pl-3 space-y-0.5 text-sm" data-testid="ask-follows">
        <p class="t-text line-clamp-3 whitespace-pre-line break-words">{{ first.question }}</p>
        <template v-if="first.answer">
          <p class="text-xs t-text-muted">{{ answeredLine(first) }}</p>
          <p class="t-text-muted line-clamp-3 whitespace-pre-line break-words">{{ first.answer }}</p>
        </template>
      </div>

      <div class="space-y-1">
        <Label :for="`${id}-who`">Who to ask</Label>
        <p v-if="people.failed" class="text-sm text-destructive" role="alert">The list of people could not be loaded. <AppButton type="button" variant="link" size="sm" class="h-auto p-0" @click="people.load">Try Again</AppButton></p>
        <select v-else :id="`${id}-who`" v-model="draft.memberId" :class="selectClass" :disabled="!people.groups" data-testid="ask-who">
          <option value="">{{ people.groups ? "Choose a person" : "Loading people…" }}</option>
          <optgroup v-for="g in people.groups ?? []" :key="g.key" :label="g.label">
            <option v-for="p in g.people" :key="p.memberId" :value="p.memberId">{{ p.name }}{{ p.until ? ` · until ${shortDay(p.until)}` : "" }}</option>
          </optgroup>
        </select>
        <AppButton v-if="canGrant && key" type="button" variant="link" size="sm" class="h-auto p-0" data-testid="give-first" @click="store.giveFirst({ ask: key })">Not listed? Give Them Access First</AppButton>
      </div>

      <div class="space-y-1">
        <Label :for="`${id}-question`">Question</Label>
        <AppTextarea :id="`${id}-question`" v-model="draft.question" rows="4" :maxlength="MAX_QUESTION" placeholder="What was this payment for?" data-testid="ask-words" />
        <p v-if="MAX_QUESTION - draft.question.length <= 200" class="text-xs t-text-muted">{{ MAX_QUESTION - draft.question.length }} characters left</p>
      </div>

      <PastBooksQuestionFileInput :model-value="draft.file ?? null" :note="fileNote" @update:model-value="(f: File | null) => (draft!.file = f)" />

      <p v-if="followsId" class="text-sm t-text-muted">About the same rows, year and account as the first question.</p>
      <div v-else-if="fromRows" class="space-y-1" data-testid="ask-rows">
        <p class="text-sm font-medium t-text">About</p>
        <div class="text-sm t-text-muted tabular-nums space-y-0.5">
          <p v-for="r in fromRows.slice(0, 3)" :key="r.id" class="break-words">{{ r.text }}</p>
          <p v-if="fromRows.length > 3">and {{ fromRows.length - 3 }} more</p>
        </div>
      </div>
      <template v-else>
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-1">
            <Label :for="`${id}-year`">Year (optional)</Label>
            <select :id="`${id}-year`" v-model="draft.year" :class="selectClass" data-testid="ask-year">
              <option value="">Any year</option>
              <option v-for="y in years" :key="y" :value="String(y)">{{ y }}</option>
            </select>
          </div>
          <div class="space-y-1">
            <Label :for="`${id}-account`">Account (optional)</Label>
            <select :id="`${id}-account`" v-model="draft.accountId" :class="selectClass" data-testid="ask-account" @change="draft.statementId = ''">
              <option value="">Any account</option>
              <option v-for="a in accounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
            </select>
          </div>
        </div>
        <div v-if="statements.length" class="space-y-1">
          <Label :for="`${id}-statement`">Statement (optional)</Label>
          <select :id="`${id}-statement`" v-model="draft.statementId" :class="selectClass" data-testid="ask-statement">
            <option value="">Any statement</option>
            <option v-for="s in statements" :key="s.id" :value="s.id">{{ period(s.periodStart, s.periodEnd) }}</option>
          </select>
        </div>
      </template>

      <p class="text-xs t-text-muted">The board, admins and the bookkeeper can read this too. It never shows on owners' pages.</p>
      <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }}</p>
    </form>
    <template #footer>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="ghost" data-testid="ask-cancel" @click="cancel">{{ saved ? "Close Without the File" : "Cancel" }}</AppButton>
        <AppButton type="button" :saving="saving.is()" :disabled="!ready" data-testid="ask-send" @click="ask">{{ saved ? "Try the File Again" : "Ask" }}</AppButton>
      </div>
    </template>
  </AppBottomSheet>
</template>
