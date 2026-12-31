<!--
  Questions — "Help label these rows" above the rows of a past year
  (docs/plan-past-years-questions.md Q2; docs/spec-past-books.md §14.4). One
  question at a time, the most money first. Choose an answer, read the preview
  of what each row becomes, then confirm. Or say it in a sentence (Q3): the
  assistant fills the answer in, and the same preview and Confirm follow. The
  worksheet does the writing and the asking; the questions and the arithmetic
  are `core/shared/bank/past-questions.ts`.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import LoanSheet from "~/components/Finances/Loan/LoanSheet.vue";
import SplitPreview from "~/components/Finances/Loan/SplitPreview.vue";
import type { LoanList } from "#core/server/utils/loans";
import { pastQuestions, planAnswer, rateDraftFor, type Question, type QuestionAnswer, type RateDraft } from "#core/shared/bank/past-questions";
import { SAY_MAX_CHARS, SAY_MAX_QUESTIONS } from "#core/shared/bank/past-say";
import { EXPENSE_CATEGORIES, lineSummary, namesOf, suggestedRowLines, wireLine, type SayResult, type YearAnswer } from "./past-years";

type Choice = "label" | "home" | "vendor" | "loan" | "own" | "income";

const props = defineProps<{
  year: YearAnswer;
  orgId: string;
  /** Questions put away for this visit. */
  putAway: ReadonlySet<string>;
  saving?: boolean;
  serverError?: string;
  /** Labels these rows with their own lines; true when all of them took it. */
  label: (parts: Array<{ rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }> }>) => Promise<boolean>;
  /** Reads a sentence against these questions (Q3); left out when the assistant is not on for this person. */
  say?: (sentence: string, questions: Array<{ kind: Question["kind"]; rowIds: string[] }>) => Promise<SayResult>;
}>();
const emit = defineEmits<{
  "put-away": [id: string];
  rate: [draft: RateDraft];
  see: [rowIds: string[]];
  "vendor-added": [vendor: { id: string; name: string }];
  "loan-added": [];
}>();

const facts = computed(() => ({
  rows: props.year.rows,
  charges: new Map(Object.entries(props.year.charges ?? {})),
}));
const questions = computed(() => pastQuestions(facts.value).filter((q) => !props.putAway.has(`${props.year.year}|${q.id}`)));
/** A question a sentence picked; otherwise the one covering the most money. */
const focus = ref("");
const current = computed<Question | null>(() => questions.value.find((q) => q.id === focus.value) ?? questions.value[0] ?? null);
const names = computed(() => namesOf(props.year));
const byId = computed(() => new Map(props.year.rows.map((r) => [r.id, r])));
const rowsOfCurrent = computed(() => current.value?.rowIds.map((id) => byId.value.get(id)!).filter(Boolean) ?? []);

// ── The answer being made ──

const choice = ref<Choice>("home");
const unit = ref("");
const vendor = ref("");
const loanId = ref("");
/** With one loan it is chosen already, and so is the one whose lender a sentence named. */
const loan = computed(() => {
  const all = props.year.loans ?? [];
  return all.find((l) => l.id === loanId.value) ?? all.find((l) => !!l.lender && l.lender === vendor.value) ?? (all.length === 1 ? all[0]! : null);
});
/** The short form for a community with no loan yet. */
const adding = ref(false);
const loanList = ref<LoanList | null>(null);
const cannotAdd = ref("");
async function addLoan() {
  cannotAdd.value = "";
  try {
    loanList.value = await $fetch<LoanList>("/api/org/loans", { query: { orgId: props.orgId } });
    if (loanList.value.canManage) return void (adding.value = true);
  } catch {
    // Not someone who sees loans.
  }
  cannotAdd.value = "Ask an admin or the Treasurer to add the loan first, under Finances › Bank Loans.";
}
const category = ref("");
const note = ref("");
const previewing = ref(false);
const rowsShown = ref(false);
/** Say it in a sentence (Q3). */
const sentence = ref("");
const sayNote = ref("");
const reading = ref(false);
const saidRate = ref<RateDraft | null>(null);
/** The rows the last answer labelled. */
const done = ref<string[]>([]);

const CHOICES: Readonly<Record<Question["kind"], Array<{ key: Choice; label: string }>>> = {
  amount: [],
  assessment: [{ key: "label", label: "Label Them" }],
  home: [{ key: "home", label: "A Home" }, { key: "income", label: "Other Income" }, { key: "loan", label: "A Loan" }, { key: "own", label: "Our Own Account" }],
  payee: [{ key: "vendor", label: "A Company or Person" }, { key: "loan", label: "A Loan Payment" }, { key: "own", label: "Our Own Account" }],
  repeat: [{ key: "income", label: "Laundry or Other Income" }, { key: "home", label: "An Owner" }, { key: "loan", label: "A Loan" }, { key: "own", label: "Our Own Account" }],
};

watch(
  () => current.value?.id,
  () => {
    const q = current.value;
    choice.value = q ? (CHOICES[q.kind][0]?.key ?? "label") : "home";
    unit.value = vendor.value = category.value = loanId.value = "";
    note.value = q?.kind === "repeat" ? "Laundry" : "";
    previewing.value = rowsShown.value = false;
    sentence.value = sayNote.value = "";
    saidRate.value = null;
  },
  { immediate: true },
);
watch([choice, unit, vendor, category, note, loanId], () => (previewing.value = false));

const answer = computed<QuestionAnswer | null>(() => {
  switch (choice.value) {
    case "label": return { type: "label" };
    case "home": return unit.value ? { type: "home", unit: unit.value, unitLabel: names.value.unit(unit.value) } : null;
    case "vendor": return category.value ? { type: "vendor", vendor: vendor.value || null, category: category.value } : null;
    case "loan": return null;
    case "own": return { type: "own" };
    default: return note.value.trim() ? { type: "income", note: note.value.trim() } : null;
  }
});

const plan = computed(() => {
  if (!previewing.value || !current.value || !answer.value) return null;
  return planAnswer(current.value, answer.value, {
    ...facts.value,
    accounts: props.year.accounts,
    funds: props.year.funds,
    fundsOn: props.year.fundsOn,
    startDate: props.year.startDate,
    units: new Set(props.year.units.map((u) => u.id)),
  });
});

/** A loan answer shows its own preview, worked out from the loan. */
const answerable = computed(() => (choice.value === "loan" ? !!loan.value : !!answer.value));
async function labelLoan(rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }>) {
  if (!(await props.label([{ rows }]))) return false;
  done.value = rows.map((r) => r.rowId);
  previewing.value = false;
  return true;
}

const preview = computed(() =>
  (plan.value?.rows ?? []).map(({ rowId, lines }) => {
    const row = byId.value.get(rowId)!;
    const shown = suggestedRowLines({ rowId, reason: "", why: [], problem: null, lines: lines.map(wireLine) });
    return {
      row,
      becomes: shown.map((l, i) => [lineSummary(l, names.value), lines.length > 1 ? money(Math.abs(l.amount)) : "", lines[i]!.note ?? ""].filter(Boolean).join(" · ")).join(" + "),
    };
  }),
);
const leftOut = computed(() => (plan.value?.left ?? []).map((l) => ({ row: byId.value.get(l.rowId)!, why: l.why })));
const noHome = computed(() => (choice.value === "label" ? (plan.value?.rows ?? []).filter((r) => r.lines.some((l) => !l.unitId)).length : 0));
const rowsWord = (n: number) => (n === 1 ? "1 row" : `${n.toLocaleString("en-US")} rows`);

async function confirm() {
  const rows = plan.value?.rows ?? [];
  if (!rows.length || props.saving) return;
  const ids = rows.map((r) => r.rowId);
  if (await props.label([{ rows: rows.map((r) => ({ rowId: r.rowId, lines: r.lines.map(wireLine) })) }])) {
    done.value = ids;
    previewing.value = false;
  }
}

const CANNOT = "I couldn't tell which answer that is. Try naming the person, company or amount, or choose below.";

/** Fills the answer in from the sentence and shows the preview. Saves nothing. */
async function readSentence() {
  const asked = current.value;
  const text = sentence.value.trim();
  if (!asked || !text || reading.value || !props.say) return;
  reading.value = true;
  sayNote.value = "";
  saidRate.value = null;
  previewing.value = false;
  // The one on screen first: "this is our plumber" means it.
  const sent = [asked, ...questions.value.filter((q) => q.id !== asked.id)].slice(0, SAY_MAX_QUESTIONS);
  const result = await props.say(text, sent.map((q) => ({ kind: q.kind, rowIds: q.rowIds })));
  reading.value = false;
  // Put away or answered while it was read: the answer is for a card no longer here.
  if (current.value?.id !== asked.id) return;
  if ("error" in result) return void (sayNote.value = result.error);
  const q = result.said ? sent[result.said.index] : undefined;
  if (!q || !questions.value.some((x) => x.id === q.id)) return void (sayNote.value = CANNOT);
  const a = result.said!.answer;
  focus.value = q.id;
  // Moving to another question clears the card; fill it after.
  await nextTick();
  sentence.value = text;
  if (a.type === "rate") {
    const draft = rateDraftFor(q, a.stream);
    saidRate.value = a.title ? { ...draft, title: a.title } : draft;
    return;
  }
  choice.value = a.type;
  unit.value = a.type === "home" ? a.unit : "";
  vendor.value = a.type === "vendor" || a.type === "loan" ? (a.vendor ?? "") : "";
  category.value = a.type === "vendor" ? a.category : "";
  if (a.type === "income") note.value = a.note;
  // A changed choice closes the preview; open it after.
  await nextTick();
  previewing.value = answerable.value;
}

const putAway = () => current.value && emit("put-away", `${props.year.year}|${current.value.id}`);
const rate = (stream: "dues" | "assessment") => emit("rate", rateDraftFor(current.value!, stream));
const openSaidRate = () => saidRate.value && emit("rate", saidRate.value);

function added(v: { id: string; label: string } | null) {
  if (v && !props.year.vendors.some((x) => x.id === v.id)) emit("vendor-added", { id: v.id, name: v.label });
}

const id = useId();
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <section v-if="current || done.length" class="ios-card p-4 space-y-3" :aria-labelledby="`${id}-title`" data-testid="past-questions">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 :id="`${id}-title`" class="type-card t-text">Help label these rows</h2>
      <span v-if="current" class="type-meta t-text-muted tabular-nums" data-testid="question-count">{{ questions.length.toLocaleString("en-US") }} left · most money first</span>
    </div>

    <p v-if="done.length" class="text-sm t-text" role="status" data-testid="question-done">
      Labelled {{ rowsWord(done.length) }}. To undo one, open it and choose Clear Label.
      <AppButton size="sm" variant="ghost" data-testid="question-show" @click="emit('see', done)">Show Them</AppButton>
    </p>

    <div v-if="current" class="space-y-3" :data-question="current.id">
      <p class="text-sm font-medium t-text break-words tabular-nums" data-testid="question-title">{{ current.title }}</p>
      <p v-if="current.hint" class="text-sm t-text-muted">{{ current.hint }}</p>
      <AppButton size="sm" variant="link" class="h-auto p-0" :aria-expanded="rowsShown" data-testid="question-rows" @click="rowsShown = !rowsShown">
        {{ rowsShown ? "Hide the rows" : `See the ${rowsWord(current.rowIds.length)}` }}
      </AppButton>
      <ul v-if="rowsShown" class="max-h-60 divide-y overflow-y-auto rounded-xl border text-sm tabular-nums">
        <li v-for="r in rowsOfCurrent" :key="r.id" class="flex flex-wrap gap-x-3 px-3 py-2">
          <span class="t-text-muted">{{ fdate(r.date) }}</span>
          <span class="min-w-0 flex-1 break-words t-text">{{ r.name }}</span>
          <span class="t-text">{{ money(Math.abs(r.amount)) }}</span>
        </li>
      </ul>

      <form v-if="say" class="max-w-xl space-y-1" data-testid="question-say" @submit.prevent="readSentence">
        <Label :for="`${id}-say`">Say it in a sentence</Label>
        <div class="flex flex-wrap items-center gap-2">
          <AppInput :id="`${id}-say`" v-model="sentence" class="min-w-0 flex-1" :maxlength="SAY_MAX_CHARS" placeholder="Jane pays for unit 312" data-testid="question-sentence" />
          <AiSpendMark />
          <AppButton type="submit" size="sm" variant="outline" :disabled="reading || !sentence.trim()" data-testid="question-read">{{ reading ? "Reading…" : "Read It" }}</AppButton>
        </div>
        <p v-if="sayNote" class="text-sm t-text-muted" role="status" data-testid="question-say-note">{{ sayNote }}</p>
      </form>
      <div v-if="saidRate" class="space-y-1" data-testid="question-said-rate">
        <p class="text-sm t-text">Read as: {{ saidRate.stream === "dues" ? "the monthly dues" : "an assessment" }} of {{ money(Number(saidRate.amount)) }}. Check it in the rate form, then save it there.</p>
        <AppButton size="sm" data-testid="question-said-rate-open" @click="openSaidRate">Open the Rate Form</AppButton>
      </div>

      <div v-if="current.kind === 'amount'" class="space-y-2">
        <p class="text-sm t-text-muted">Say what it was and the rate form opens, filled in. Once it is saved, these rows are suggested from it.</p>
        <div class="flex flex-wrap gap-2">
          <AppButton size="sm" data-testid="question-assessment" @click="rate('assessment')">It Was an Assessment</AppButton>
          <AppButton size="sm" variant="outline" data-testid="question-dues" @click="rate('dues')">It Was the Dues</AppButton>
          <AppButton size="sm" variant="ghost" data-testid="question-later" @click="putAway">Ask Me Later</AppButton>
        </div>
      </div>

      <template v-else>
        <div v-if="CHOICES[current.kind].length > 1" class="flex flex-wrap gap-2" role="group" aria-label="What it is">
          <AppButton v-for="c in CHOICES[current.kind]" :key="c.key" size="sm" :variant="choice === c.key ? 'default' : 'outline'" :aria-pressed="choice === c.key" :data-choice="c.key" @click="choice = c.key">{{ c.label }}</AppButton>
        </div>

        <div v-if="choice === 'home'" class="max-w-sm space-y-1">
          <Label :for="`${id}-home`">Home</Label>
          <select :id="`${id}-home`" v-model="unit" :class="selectClass" data-testid="question-home">
            <option value="">Choose a home</option>
            <option v-for="u in year.units" :key="u.id" :value="u.id">{{ u.label }}</option>
          </select>
        </div>
        <div v-else-if="choice === 'income'" class="max-w-sm space-y-1">
          <Label :for="`${id}-note`">What it is</Label>
          <AppInput :id="`${id}-note`" v-model="note" placeholder="Laundry, parking, a rental" data-testid="question-note" />
        </div>
        <div v-else-if="choice === 'loan'" class="max-w-sm space-y-1" data-testid="question-loan">
          <template v-if="year.loans?.length">
            <Label :for="`${id}-loan`">Which loan?</Label>
            <select :id="`${id}-loan`" :value="loan?.id ?? ''" :class="selectClass" @change="loanId = ($event.target as HTMLSelectElement).value">
              <option value="">Choose the loan</option>
              <option v-for="l in year.loans" :key="l.id" :value="l.id">{{ l.name }}</option>
            </select>
          </template>
          <template v-else>
            <!-- allow-bare-empty: a note above the button that fixes it, inside the answer. -->
            <p class="text-sm t-text-muted">No loan is recorded yet. A name and the lender are enough to start.</p>
            <AppButton size="sm" variant="outline" data-testid="question-add-loan" @click="addLoan">Add the Loan</AppButton>
            <p v-if="cannotAdd" class="text-sm t-text-muted" role="status">{{ cannotAdd }}</p>
          </template>
        </div>
        <div v-else-if="choice === 'vendor'" class="grid max-w-xl gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <Label :for="`${id}-category`">What it was for</Label>
            <select :id="`${id}-category`" v-model="category" :class="selectClass" data-testid="question-category">
              <option value="">Choose a category</option>
              <option v-for="c in EXPENSE_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
            </select>
          </div>
          <div v-if="year.canAddVendors" class="space-y-1">
            <Label :for="`${id}-vendor`">Vendor (optional)</Label>
            <VendorsPicker
              :key="current.id"
              :org-id="orgId"
              :input-id="`${id}-vendor`"
              :model-value="vendor || null"
              :label="vendor ? names.vendor(vendor) : ''"
              :offer="current.who"
              :category="category || null"
              @update:model-value="vendor = $event ?? ''"
              @picked="added"
            />
          </div>
          <div v-else-if="year.vendors.length" class="space-y-1">
            <Label :for="`${id}-vendor`">Vendor (optional)</Label>
            <select :id="`${id}-vendor`" v-model="vendor" :class="selectClass" data-testid="question-vendor">
              <option value="">None</option>
              <option v-for="v in year.vendors" :key="v.id" :value="v.id">{{ v.name }}</option>
            </select>
          </div>
        </div>

        <div v-if="!previewing" class="flex flex-wrap gap-2">
          <AppButton size="sm" :disabled="!answerable" data-testid="question-preview" @click="previewing = true">Preview</AppButton>
          <AppButton size="sm" variant="ghost" data-testid="question-later" @click="putAway">Ask Me Later</AppButton>
          <AppButton size="sm" variant="ghost" data-testid="question-unknown" @click="putAway">I Don't Know</AppButton>
        </div>

        <div v-else-if="choice === 'loan' && loan" class="space-y-2">
          <SplitPreview :org-id="orgId" :loan-id="loan.id" :row-ids="current.rowIds" :label="labelLoan" :saving="saving" />
          <AppButton size="sm" variant="ghost" @click="previewing = false">Back</AppButton>
        </div>

        <div v-else-if="plan" class="space-y-2" data-testid="question-plan">
          <p class="text-sm t-text">
            {{ preview.length ? `${rowsWord(preview.length)} will be labelled. Nothing is saved until you confirm.` : "No row can be labelled this way." }}
            <template v-if="noHome">{{ noHome === 1 ? "1 is saved with no home" : `${noHome} are saved with no home` }}, to be named later.</template>
          </p>
          <ul v-if="preview.length" class="max-h-60 divide-y overflow-y-auto rounded-xl border text-sm tabular-nums" data-testid="question-changes">
            <li v-for="p in preview" :key="p.row.id" class="px-3 py-2">
              <span class="block break-words t-text">{{ fdate(p.row.date) }} · {{ p.row.name }} · {{ money(Math.abs(p.row.amount)) }}</span>
              <span class="block text-xs t-text-muted">{{ p.becomes }}</span>
            </li>
          </ul>
          <details v-if="leftOut.length" class="text-sm" data-testid="question-left">
            <summary class="cursor-pointer t-text">{{ rowsWord(leftOut.length) }} left for you</summary>
            <ul class="mt-1 space-y-0.5 t-text-muted tabular-nums">
              <li v-for="l in leftOut" :key="l.row.id">{{ fdate(l.row.date) }} · {{ l.row.name }}: {{ l.why }}</li>
            </ul>
          </details>
          <div class="flex flex-wrap gap-2">
            <AppButton v-if="preview.length" size="sm" :saving="saving" data-testid="question-confirm" @click="confirm">Label {{ preview.length === 1 ? "1 Row" : `${preview.length} Rows` }}</AppButton>
            <AppButton size="sm" variant="ghost" @click="previewing = false">Back</AppButton>
            <AppButton v-if="!preview.length" size="sm" variant="ghost" @click="putAway">Ask Me Later</AppButton>
          </div>
        </div>
      </template>
      <p v-if="serverError && previewing" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
    </div>
    <LoanSheet v-if="loanList" v-model:open="adding" :org-id="orgId" :options="loanList.options" @saved="emit('loan-added')" />
  </section>
</template>
