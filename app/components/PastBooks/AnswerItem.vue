<!--
  One thing to answer in Past Years' list (docs/spec-past-years-answer-list.md
  §5): a payee, an amount, an assessment, the transfers, or an account that is
  not here. Closed it is two lines and its buttons; open it has the choices,
  the preview of what each row becomes, and the loan's split. The list does the
  writing; the questions and the arithmetic are `core/shared/bank/past-questions.ts`
  and `answer-list.ts`.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import LoanSheet from "~/components/Finances/Loan/LoanSheet.vue";
import SplitPreview from "~/components/Finances/Loan/SplitPreview.vue";
import type { LoanList } from "#core/server/utils/loans";
import { planAnswer, rateDraftFor, type QuestionAnswer, type RateDraft } from "#core/shared/bank/past-questions";
import type { SaidAnswer } from "#core/shared/bank/past-say";
import { EXPENSE_CATEGORIES, lineSummary, namesOf, suggestedRowLines, wireLine, type YearAnswer } from "./past-years";
import { choicesFor, chosenLoan, firstChoice, rowsWord, suggestionText, transfersWord, type AnswerItem, type ChoiceKey, type Part } from "./answer-list";

const props = defineProps<{
  item: AnswerItem;
  year: YearAnswer;
  orgId: string;
  open: boolean;
  phone?: boolean;
  /** In the side panel: one field a line. */
  side?: boolean;
  saving?: boolean;
  /** This item's Confirm was pressed and is being saved. */
  pressed?: boolean;
  /** No press for a moment after a write (F33). */
  resting?: boolean;
  serverError?: string;
  /** May add an account. */
  canAddAccount?: boolean;
  /** "Owners already see …" for these rows, or null. */
  once: (rowIds: string[]) => string | null;
  /** A sentence is being read: an open preview closes. */
  reading?: boolean;
  /** What a sentence read this item's answer as. */
  said?: { n: number; answer: SaidAnswer } | null;
  /** Labels these rows; true when all of them took it. */
  label: (parts: Part[]) => Promise<boolean>;
}>();
const emit = defineEmits<{
  toggle: [];
  confirm: [];
  "put-away": [];
  rate: [draft: RateDraft];
  /** The payee's rows in the list, or only these. */
  see: [];
  "leave-out": [];
  "add-account": [last4: string];
  "vendor-added": [vendor: { id: string; name: string }];
  "loan-added": [];
}>();

const names = computed(() => namesOf(props.year));
const byId = computed(() => new Map(props.year.rows.map((r) => [r.id, r])));
const rowsOf = (ids: readonly string[]) => ids.map((id) => byId.value.get(id)!).filter(Boolean);
const rows = computed(() => rowsOf(props.item.rowIds));
const question = computed(() => props.item.question);

// ── The closed line ──

const first = computed(() => {
  const i = props.item;
  if (i.kind === "payee") return `· ${rowsWord(i.rowIds.length)} · ${money(i.totalCents / 100)} ${i.direction}`;
  if (i.kind === "transfers") return `· ${transfersWord(i.pairs!.length)} · ${money(i.totalCents / 100)}`;
  return "";
});
/** The payee's question, in words. */
const asks = computed(() => {
  const q = question.value;
  if (props.item.kind !== "payee" || !q) return "";
  if (!props.item.asked) return q.title;
  if (q.kind === "home") return `Which home does ${q.who} pay for?`;
  return q.kind === "payee" ? `Who is ${q.who}?` : "Is this laundry or other income?";
});
const suggested = computed(() => (props.item.suggestion ? `Suggested: ${suggestionText(props.item.suggestion, rows.value, names.value)}` : ""));
/** The second line is the question itself, so the open item does not say it again. */
const askedOnLine = computed(() => !suggested.value && !props.item.held && !props.item.loan && !props.item.homeChoice);
const onceSentence = computed(() => props.once(props.item.rowIds));

/** Confirm is on the closed line, so what it cannot undo is said there too. */
const confirms = computed(() => props.item.kind === "transfers" || props.item.ready);
const hasButton = computed(() => props.item.kind !== "payee" || !props.item.bank || !props.phone);
/** A phone's bank item with no Confirm has no choices: its rows are labelled one by one. */
const onlySee = computed(() => !hasButton.value && !props.item.ready);
const verb = computed(() => (props.item.kind === "transfers" ? "See" : props.item.ready ? "Change" : "Answer"));

// ── The answer being made ──

const choice = ref<ChoiceKey | null>(null);
const unit = ref("");
const vendor = ref("");
const category = ref("");
const note = ref("");
const loanId = ref("");
const previewing = ref(false);
const rowsShown = ref(false);
const saidRate = ref<RateDraft | null>(null);

const choices = computed(() => choicesFor(props.item, !!props.phone));

function start() {
  const f = firstChoice(props.item, !!props.phone);
  choice.value = f.choice;
  unit.value = f.unit;
  category.value = f.category;
  vendor.value = f.vendor;
  note.value = f.note;
  loanId.value = "";
  previewing.value = false;
  rowsShown.value = props.item.kind === "transfers";
  saidRate.value = null;
}
watch(() => props.open, (open) => open && start(), { immediate: true });
// A partial answer can leave another question, with other choices.
watch(() => choices.value.map((c) => c.key).join(), () => {
  if (choices.value.length && !choices.value.some((c) => c.key === choice.value)) start();
});
watch([choice, unit, vendor, category, note, loanId], () => (previewing.value = false));

watch(() => props.reading, (now) => {
  if (!now) return;
  previewing.value = false;
  saidRate.value = null;
});

/** Fills the answer in from a sentence and shows the preview. Saves nothing. */
watch(() => props.said?.n, async () => {
  const a = props.said?.answer;
  if (!a) return;
  if (a.type === "rate") {
    const draft = rateDraftFor(question.value!, a.stream);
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
}, { immediate: true });

const loan = computed(() => chosenLoan(props.year.loans ?? [], loanId.value, vendor.value));
/** An item that looks like a loan answers all its rows; a question, its own. */
const loanRows = computed(() => (props.item.loan ? props.item.rowIds : (question.value?.rowIds ?? props.item.rowIds)));

const answer = computed<QuestionAnswer | null>(() => {
  switch (choice.value) {
    case "label": return { type: "label" };
    case "home": return unit.value ? { type: "home", unit: unit.value, unitLabel: names.value.unit(unit.value) } : null;
    case "vendor": return category.value ? { type: "vendor", vendor: vendor.value || null, category: category.value } : null;
    case "own": return { type: "own" };
    case "income": return note.value.trim() ? { type: "income", note: note.value.trim() } : null;
    default: return null;
  }
});
const answerable = computed(() => (choice.value === "loan" ? !!loan.value : !!answer.value));

const plan = computed(() => {
  if (!previewing.value || !question.value || !answer.value) return null;
  return planAnswer(question.value, answer.value, {
    rows: props.year.rows,
    charges: new Map(Object.entries(props.year.charges ?? {})),
    accounts: props.year.accounts,
    funds: props.year.funds,
    fundsOn: props.year.fundsOn,
    startDate: props.year.startDate,
    units: new Set(props.year.units.map((u) => u.id)),
  });
});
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

/** The short choices answer only the question's rows, and the item says so. */
const partly = computed(() => {
  const q = question.value;
  const i = props.item;
  if (!i.asked || !q || i.kind !== "payee" || i.loan || choice.value === "all" || q.rowIds.length >= i.rowIds.length) return "";
  const rest = i.rowIds.length - q.rowIds.length;
  const why = i.direction === "in" ? `${rest === 1 ? "names" : "name"} a home` : `${rest === 1 ? "has" : "have"} a suggestion`;
  return `This answers ${q.rowIds.length} of the ${rowsWord(i.rowIds.length)}. The other ${rest} already ${why} and ${rest === 1 ? "stays" : "stay"} here.`;
});

// ── Presses ──

const root = ref<HTMLElement | null>(null);
const planLine = ref<HTMLElement | null>(null);

async function showPreview() {
  previewing.value = true;
  await nextTick();
  planLine.value?.focus();
}
async function back() {
  previewing.value = false;
  await nextTick();
  root.value?.querySelector<HTMLElement>('[data-testid="question-preview"]')?.focus();
}
/**
 * The question is answered and only its payee's other rows are left: they name
 * their own home or vendor, so the answer just given is not kept for them.
 */
function answered(wasAsked: boolean) {
  if (wasAsked && !props.item.asked) start();
  else previewing.value = false;
}
async function confirmPlan() {
  const made = plan.value?.rows ?? [];
  if (!made.length || props.saving || props.resting) return;
  const wasAsked = props.item.asked;
  if (await props.label([{ rows: made.map((r) => ({ rowId: r.rowId, lines: r.lines.map(wireLine) })) }])) answered(wasAsked);
}
async function labelLoan(made: Array<{ rowId: string; lines: Array<Record<string, unknown>> }>) {
  const asked = new Set(loanRows.value);
  const wasAsked = props.item.asked;
  if (!(await props.label([{ rows: made }]))) return false;
  // Nothing of what was previewed is left: the rows that stay are another question.
  await nextTick();
  const sent = new Set(made.map((r) => r.rowId));
  if (!loanRows.value.some((id) => asked.has(id) && !sent.has(id))) answered(wasAsked);
  return true;
}
function save(lines: Array<ReturnType<typeof wireLine>>) {
  const { amount: _whole, forMonths: _months, ...label } = lines[0]!;
  void props.label([{ rowIds: [...props.item.rowIds], label }]);
}
const rate = (stream: "dues" | "assessment") => emit("rate", rateDraftFor(question.value!, stream));

// ── The loan ──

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
const added = ref(false);
function saved() {
  added.value = true;
  emit("loan-added");
}
const id = useId();
watch(() => props.year.loans?.length ?? 0, async (n) => {
  if (!n || !added.value) return;
  added.value = false;
  await nextTick();
  document.getElementById(`${id}-loan`)?.focus();
});

function vendorAdded(v: { id: string; label: string } | null) {
  if (v && !props.year.vendors.some((x) => x.id === v.id)) emit("vendor-added", { id: v.id, name: v.label });
}
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <li ref="root" class="space-y-2 p-3" :data-item="item.id" :data-payee="item.kind === 'payee' ? item.id : undefined" :data-unknown="item.unknown?.last4" :data-question="item.asked ? question?.id : undefined">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 flex-1 basis-40 space-y-0.5">
        <h3 tabindex="-1" class="text-sm t-text break-words tabular-nums"><span class="font-medium">{{ item.label }}</span> {{ first }}</h3>
        <template v-if="item.kind === 'payee'">
          <p v-if="item.loan" class="text-xs t-text-muted">{{ item.direction === "out" ? "Looks like a loan payment." : "Looks like loan money received." }}</p>
          <template v-else>
            <p v-if="suggested" class="text-xs t-text-muted">{{ suggested }}</p>
            <p v-else-if="item.homeChoice" class="text-xs t-text-muted" data-testid="payee-home-choice">{{ item.homeChoice }}</p>
            <p v-if="item.held" class="text-xs t-text-muted" data-testid="payee-held">{{ item.held }}</p>
          </template>
          <p v-if="askedOnLine && asks" class="text-xs t-text-muted">{{ asks }}</p>
        </template>
        <p v-else-if="item.kind === 'amount'" class="text-xs t-text-muted">Was there an assessment of this amount?</p>
        <p v-else-if="item.kind === 'assessment'" class="text-xs t-text-muted">These match an assessment. Label them?</p>
        <p v-else-if="item.kind === 'transfers'" class="text-xs t-text-muted">Each one left one account and reached another.</p>
        <p v-if="confirms && onceSentence && !open" class="text-xs text-warning" data-testid="label-once">{{ onceSentence }}</p>
      </div>
      <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        <AppButton v-if="confirms" size="sm" variant="outline" :saving="saving && pressed" :disabled="saving" :aria-disabled="resting || undefined" :class="resting && 'opacity-50'" :aria-label="`Confirm ${item.label}`" :data-testid="item.kind === 'transfers' ? 'transfers-confirm' : 'payee-confirm'" @click="emit('confirm')">Confirm</AppButton>
        <AppButton v-if="onlySee" size="sm" variant="ghost" :aria-label="`See the Rows ${item.label}`" data-testid="payee-see" @click="emit('see')">See the Rows</AppButton>
        <AppButton v-else-if="hasButton" size="sm" variant="ghost" :aria-expanded="open" :aria-label="`${open ? 'Close' : verb} ${item.label}`" data-testid="payee-change" @click="emit('toggle')">{{ open ? "Close" : verb }}</AppButton>
      </div>
    </div>

    <div v-if="open" class="space-y-3">
      <p v-if="asks && !askedOnLine" class="text-sm font-medium t-text break-words">{{ asks }}</p>
      <p v-if="partly" class="text-sm t-text-muted">{{ partly }}</p>
      <p v-if="onceSentence" class="text-sm text-warning" data-testid="label-once">{{ onceSentence }}</p>

      <div class="flex flex-wrap gap-x-4 gap-y-1">
        <AppButton size="sm" variant="link" class="h-auto p-0" :aria-expanded="rowsShown" data-testid="question-rows" @click="rowsShown = !rowsShown">
          <template v-if="item.kind === 'transfers'">{{ rowsShown ? "Hide the transfers" : item.pairs!.length === 1 ? "Show the transfer" : `Show the ${transfersWord(item.pairs!.length)}` }}</template>
          <template v-else>{{ rowsShown ? "Hide the rows" : item.rowIds.length === 1 ? "Show the row" : `Show the ${rowsWord(item.rowIds.length)}` }}</template>
        </AppButton>
        <AppButton v-if="item.kind === 'payee' && !phone" size="sm" variant="link" class="h-auto p-0" data-testid="payee-see" @click="emit('see')">See the Rows</AppButton>
      </div>
      <ul v-if="rowsShown && item.pairs" class="max-h-60 divide-y overflow-y-auto rounded-xl border text-sm tabular-nums" data-testid="transfer-list">
        <li v-for="p in item.pairs" :key="p.id" class="flex flex-wrap items-center gap-x-3 px-3 py-2">
          <span class="t-text-muted">{{ fdate(p.date) }}</span>
          <span class="min-w-0 flex-1 t-text">{{ p.from }} to {{ p.to }}</span>
          <span class="t-text">{{ money(p.amount) }}</span>
        </li>
      </ul>
      <ul v-else-if="rowsShown" class="max-h-60 divide-y overflow-y-auto rounded-xl border text-sm tabular-nums">
        <li v-for="r in rows" :key="r.id" class="flex flex-wrap gap-x-3 px-3 py-2">
          <span class="t-text-muted">{{ fdate(r.date) }}</span>
          <span class="min-w-0 flex-1 break-words t-text">{{ r.name }}</span>
          <span class="t-text">{{ money(Math.abs(r.amount)) }}</span>
        </li>
      </ul>

      <template v-if="item.kind === 'amount'">
        <div v-if="saidRate" class="space-y-1" data-testid="question-said-rate">
          <p class="text-sm t-text" role="status">Read as: {{ saidRate.stream === "dues" ? "the monthly dues" : "an assessment" }} of {{ money(Number(saidRate.amount)) }}. Check it in the rate form, then save it there.</p>
          <AppButton size="sm" data-testid="question-said-rate-open" @click="emit('rate', saidRate)">Open the Rate Form</AppButton>
        </div>
        <div class="space-y-2">
          <p class="text-sm t-text-muted">{{ year.canUpload ? "Say what it was and the rate form opens, filled in. Once it is saved, these rows are suggested from it. Each payer is also in this list, to say which home they pay for." : "An admin, the Treasurer or the Secretary can say what this was, under Setup › Rates." }}</p>
          <div class="flex flex-wrap gap-2">
            <template v-if="year.canUpload">
              <AppButton size="sm" data-testid="question-assessment" @click="rate('assessment')">It Was an Assessment</AppButton>
              <AppButton size="sm" variant="outline" data-testid="question-dues" @click="rate('dues')">It Was the Dues</AppButton>
            </template>
            <AppButton size="sm" variant="ghost" data-testid="question-later" @click="emit('put-away')">Ask Me Later</AppButton>
          </div>
        </div>
      </template>

      <div v-else-if="item.kind === 'unknown'" class="flex flex-wrap gap-2">
        <AppButton v-if="canAddAccount" size="sm" variant="outline" @click="emit('add-account', item.unknown!.last4)">Add That Account</AppButton>
        <AppButton size="sm" variant="ghost" :disabled="saving" @click="emit('leave-out')">Leave It Out</AppButton>
        <AppButton size="sm" variant="ghost" data-testid="question-later" @click="emit('put-away')">Ask Me Later</AppButton>
      </div>

      <template v-else-if="item.kind !== 'transfers'">
        <div v-if="choices.length > 1" class="flex flex-wrap gap-2" role="group" aria-label="What it is">
          <AppButton v-for="c in choices" :key="c.key" size="sm" :variant="choice === c.key ? 'default' : 'outline'" :aria-pressed="choice === c.key" :data-choice="c.key" @click="choice = c.key">{{ c.label }}</AppButton>
        </div>

        <template v-if="choice === 'all'">
          <PastBooksLineEditor
            :year="year"
            :rows="rows"
            :seed="item.suggestion"
            :org-id="orgId"
            bulk
            :narrow="side"
            :saving="saving"
            :server-error="serverError"
            @save="save"
            @close="emit('toggle')"
            @vendor-added="(v) => emit('vendor-added', v)"
          />
          <AppButton v-if="!item.bank" size="sm" variant="ghost" data-testid="question-later" @click="emit('put-away')">Ask Me Later</AppButton>
        </template>

        <template v-else>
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
              <p class="text-sm t-text-muted">No loan is recorded yet. To add one you need a name and the day it was signed. Choose the lender too if it is already one of your vendors.</p>
              <AppButton size="sm" variant="outline" data-testid="question-add-loan" @click="addLoan">Add the Loan</AppButton>
              <p v-if="cannotAdd" class="text-sm t-text-muted" role="status">{{ cannotAdd }}</p>
            </template>
          </div>
          <div v-else-if="choice === 'vendor'" class="grid max-w-xl gap-3" :class="side ? '' : 'sm:grid-cols-2'">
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
                :org-id="orgId"
                :input-id="`${id}-vendor`"
                :model-value="vendor || null"
                :label="vendor ? names.vendor(vendor) : ''"
                :offer="question?.who"
                :category="category || null"
                @update:model-value="vendor = $event ?? ''"
                @picked="vendorAdded"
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
            <AppButton size="sm" :disabled="!answerable" data-testid="question-preview" @click="showPreview">Preview</AppButton>
            <AppButton size="sm" variant="ghost" data-testid="question-later" @click="emit('put-away')">Ask Me Later</AppButton>
            <AppButton size="sm" variant="ghost" data-testid="question-unknown" @click="emit('put-away')">I Don't Know</AppButton>
          </div>

          <div v-else-if="choice === 'loan' && loan" ref="planLine" tabindex="-1" class="space-y-2">
            <SplitPreview :org-id="orgId" :loan-id="loan.id" :row-ids="loanRows" :label="labelLoan" :saving="saving || resting" />
            <AppButton size="sm" variant="ghost" @click="back">Back</AppButton>
          </div>

          <div v-else-if="plan" class="space-y-2" data-testid="question-plan">
            <p ref="planLine" tabindex="-1" class="text-sm t-text">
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
              <AppButton v-if="preview.length" size="sm" :saving="saving" :aria-disabled="resting || undefined" :class="resting && 'opacity-50'" data-testid="question-confirm" @click="confirmPlan">Label {{ preview.length === 1 ? "1 Row" : `${preview.length} Rows` }}</AppButton>
              <AppButton size="sm" variant="ghost" @click="back">Back</AppButton>
              <AppButton v-if="!preview.length" size="sm" variant="ghost" @click="emit('put-away')">Ask Me Later</AppButton>
            </div>
          </div>
        </template>
      </template>
      <p v-if="serverError && choice !== 'all'" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
      <LoanSheet v-if="loanList" v-model:open="adding" :org-id="orgId" :options="loanList.options" @saved="saved" />
    </div>
  </li>
</template>
