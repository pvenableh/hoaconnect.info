<!--
  LineEditor — what a past bank row is (docs/spec-past-books.md §4, §14): one
  line, or several across homes and funds that add up to the row. It refuses as
  the routes do, in their words, before anything is sent. ⌘↩ saves and moves on.

  `bulk` labels several rows with one line, the whole of each row. `sheet` puts
  it in a full-height sheet (the phone) with the remainder above Save Lines.
  `readOnly` (a closed year, or no right to label) shows the lines only.
  `suggest` (a past books helper, PB.11): the lines are sent as a suggestion
  an officer or an admin confirms; no Clear Label.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import { payeeOfRow } from "#core/shared/bank/payee-key";
import { HOME_KINDS, LOAN_KINDS, type LineDraft, type LineKind } from "#core/shared/bank/row-lines";
import { monthsFromTo } from "#core/shared/finance/covered-months";
import CoversMonths from "~/components/Finance/CoversMonths.vue";
import { LOAN_EXPENSE_CATEGORIES } from "#core/shared/finance/categories";
import {
  EXPENSE_CATEGORIES, OWNER_CATEGORIES, KIND_LABELS, amountText, blankLine, contextOf, draftsFor, kindsFor, leftCents, lineSummary, monthChoices, monthLabel,
  namesOf, refusalText, signedCents, spreadOver, toCents, toLineDraft, wireLine, type DraftLine, type PastRow, type YearAnswer,
} from "./past-years";

const props = defineProps<{
  year: YearAnswer;
  /** One row, or the selected rows when `bulk`. */
  rows: PastRow[];
  bulk?: boolean;
  sheet?: boolean;
  readOnly?: boolean;
  /** Why it is read only, when the reason is worth saying. */
  readOnlyWhy?: string | null;
  suggest?: boolean;
  /** These lines are being written. */
  saving?: boolean;
  /** The label is being cleared. */
  clearing?: boolean;
  /** What the server refused, if it did. */
  serverError?: string;
  /** For the vendor search; without it the plain list shows. */
  orgId?: string;
  /** In bulk, the suggestion to start from. */
  seed?: PastRow["suggestion"];
  /** In the side panel: one field a line, the buttons kept in view. */
  narrow?: boolean;
  /** Docked at the window's bottom: the buttons stay in view. */
  docked?: boolean;
}>();
const emit = defineEmits<{
  save: [lines: Array<ReturnType<typeof wireLine>>, opts: { next: boolean }];
  clear: [];
  close: [];
  /** A vendor picked or added that the year's answer does not list. */
  "vendor-added": [vendor: { id: string; name: string }];
}>();

const row = computed(() => props.rows[0]!);
const names = computed(() => namesOf(props.year));
const signs = computed(() => props.rows.map((r) => Math.sign(r.amount)));
const kinds = computed(() => kindsFor(signs.value, props.rows.every((r) => r.uploaded), !!props.year.loans?.length));
const moneyIn = computed(() => signs.value.every((s) => s > 0));
const kindLabel = (k: LineKind) => (k === "expense" && moneyIn.value ? "Refund or returned payment" : KIND_LABELS[k]);
const unitOptions = computed(() => props.year.units.map((u) => ({ value: u.id, label: u.label })));
/** Labelling one sender's money in: their name is saved on the home chosen (F7). */
const oneSender = computed(() => !!props.bulk && moneyIn.value && !!row.value.payeeKey && props.rows.every((r) => r.payeeKey === row.value.payeeKey));

function firstDrafts(): DraftLine[] {
  if (!props.bulk) return draftsFor(row.value, props.year);
  const [first] = draftsFor({ ...row.value, lines: [], suggestion: props.seed ?? null, unit: null, vendor: null }, props.year);
  const line = kinds.value.includes(first!.kind) ? first! : blankLine(kinds.value[0]!);
  // Empty is each row's own account fund. A fund shows only when every row's suggestion names it, as Confirm sends it.
  const funds = new Set(props.rows.map((r) => r.suggestion?.fund ?? null));
  return [{ ...line, fund: funds.size === 1 ? ([...funds][0] ?? "") : "" }];
}
const lines = ref<DraftLine[]>(firstDrafts());

// ── The vendor (F13) ──
/** The bank's name for who was paid, offered when every row names the same one. */
const vendorOffer = computed(() => {
  const found = new Set(props.rows.map((r) => payeeOfRow({ name: r.name }).label));
  return found.size === 1 ? [...found][0]! : "";
});
const vendorCategory = (l: DraftLine) => l.category || null;
function picked(l: DraftLine, v: { id: string; label: string; default_category: string | null } | null) {
  if (!v) return;
  if (!props.year.vendors.some((x) => x.id === v.id)) emit("vendor-added", { id: v.id, name: v.label });
  if (!l.category && v.default_category) l.category = v.default_category;
}
const refusal = ref("");
const id = useId();

// ── The loan (docs/plan-loan-tracking.md §4.1) ──
const loans = computed(() => props.year.loans ?? []);
const onlyLoan = computed(() => (loans.value.length === 1 ? loans.value[0]!.id : ""));
/** A draw or principal needs a loan; interest or a loan's fee may name one. */
const takesLoan = (l: DraftLine) =>
  !!loans.value.length && (LOAN_KINDS.has(l.kind) || (l.kind === "expense" && (LOAN_EXPENSE_CATEGORIES as readonly string[]).includes(l.category)));
/** With one loan it is chosen already (§4.3); interest and a fee follow the loan's fund. */
function setLoan(l: DraftLine, loan: string) {
  l.loan = loan;
  const fund = loans.value.find((x) => x.id === loan)?.fund;
  if (l.kind === "expense" && fund && props.year.fundsOn) l.fund = fund;
}
function setKind(l: DraftLine) {
  // A category belongs to its kind, and so do the months.
  l.category = "";
  const allowed = monthChoices(l.kind, props.year.startDate, props.year.year);
  if (l.months.some((m) => !allowed.includes(m.month))) l.months = [];
  if (LOAN_KINDS.has(l.kind)) setLoan(l, l.loan || onlyLoan.value);
}
function setCategory(l: DraftLine) {
  if (l.category === "loan_interest" && !l.loan && onlyLoan.value) setLoan(l, onlyLoan.value);
}
const loanFunds = computed(() => new Map(loans.value.map((l) => [l.id, l.fund])));

const left = computed(() => (props.bulk ? 0 : leftCents(row.value, lines.value)));
const leftText = computed(() => `${left.value < 0 ? "−" : ""}${money(Math.abs(left.value) / 100)} left`);

const accountFund = (r: PastRow) => props.year.accounts.find((a) => a.id === r.account)?.fund ?? null;
const lineDrafts = (r: PastRow): LineDraft[] =>
  lines.value.map((d) => toLineDraft(d, Math.sign(r.amount) || 1, accountFund(r), props.bulk ? toCents(r.amount) : undefined, props.year.fundsOn, loanFunds.value));

function submit(next: boolean) {
  if (props.readOnly || props.saving) return;
  const ctx = contextOf(props.year);
  const refused = props.rows.map((r) => ({ r, text: refusalText(r, lineDrafts(r), ctx) })).filter((x) => x.text);
  if (refused.length) {
    refusal.value = props.bulk && props.rows.length > 1 ? `${refused.length} of ${props.rows.length} rows cannot take this. ${refused[0]!.text}` : refused[0]!.text!;
    return;
  }
  refusal.value = "";
  // In bulk the account's fund is not filled in here: the route gives each row its own.
  const made = (props.bulk ? lines.value.map((d) => toLineDraft(d, Math.sign(row.value.amount) || 1, null, toCents(row.value.amount), props.year.fundsOn, loanFunds.value)) : lineDrafts(row.value)).map(wireLine);
  // A bulk label is one line with no amount: the route gives each row the whole of its own.
  emit("save", made, { next });
}

function onKeydown(e: KeyboardEvent) {
  // The phone sheet answers ⌘↩ and Escape itself.
  if (props.sheet) return;
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    submit(true);
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  }
}
watch(lines, () => (refusal.value = ""), { deep: true });
/** Ticking another row keeps what was chosen; the refusal was about the old set. */
watch(() => props.rows.length, () => (refusal.value = ""));

function addLine() {
  const rest = Math.max(left.value, 0);
  lines.value.push(blankLine(lines.value.at(-1)!.kind, { fund: lines.value.at(-1)!.fund, category: lines.value.at(-1)!.category, amount: rest ? amountText(rest) : "" }));
}
const removeLine = (key: number) => (lines.value = lines.value.filter((l) => l.key !== key));

// ── A deposit across homes (E.4) ──
const acrossHomes = computed(() => !props.bulk && moneyIn.value && lines.value.some((l) => l.kind === "owner_payment"));
/** Equal shares of the row, the odd cents on the last. */
function splitEvenly() {
  const shares = spreadOver(lines.value.map((l) => String(l.key)), Math.abs(toCents(row.value.amount)));
  lines.value.forEach((l, i) => setAmount(l, shares[i]!.amount));
}
/** Lines that add up are all shared out again; else the new home takes what is left. */
function addHome() {
  const even = !left.value;
  const last = lines.value.at(-1)!;
  lines.value.push(blankLine("owner_payment", { fund: last.fund, category: last.category, amount: left.value > 0 ? amountText(left.value) : "" }));
  if (even) splitEvenly();
}

const lineCents = (l: DraftLine) => (props.bulk ? 0 : Math.abs(signedCents(l.amount, 1) || 0));
function setMonths(l: DraftLine, months: string[]) {
  l.months = spreadOver(months.sort(), lineCents(l));
}
function addMonth(l: DraftLine, event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value) setMonths(l, [...l.months.map((m) => m.month), select.value]);
  select.value = "";
}
function setAmount(l: DraftLine, value: string) {
  l.amount = value;
  if (l.months.length) setMonths(l, l.months.map((m) => m.month));
}

const choices = (l: DraftLine) => monthChoices(l.kind, props.year.startDate, props.year.year).filter((m) => !l.months.some((x) => x.month === m));
const takesFund = (k: LineKind) => !["transfer", "not_ours", "unexplained"].includes(k) && !LOAN_KINDS.has(k);
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";

const root = ref<HTMLElement | null>(null);
const Sheet = resolveComponent("AppBottomSheet");
/** `h` home, `c` category, else the kind: the first line's. */
function focusField(name: "kind" | "home" | "category") {
  const box = root.value?.querySelector(`[data-field="${name}"]`) ?? root.value?.querySelector('[data-field="kind"]');
  const el = box?.matches("input, select") ? box : box?.querySelector("input, select");
  (el as HTMLElement | null)?.focus();
}
defineExpose({ focusField, submit, form: root });
</script>

<template>
  <component
    :is="sheet ? Sheet : 'div'"
    v-bind="sheet ? { open: true, title: bulk ? `Label ${rows.length} rows` : readOnly ? 'This row' : suggest ? 'Suggest a label' : 'Label this row', detents: ['large'], closeButton: readOnly } : {}"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <form :id="`pb-lines-${id}`" ref="root" class="space-y-4" data-testid="line-editor" @submit.prevent="submit(!sheet)" @keydown="onKeydown">
      <p v-if="sheet && !bulk" class="text-sm t-text tabular-nums">{{ fdate(row.date) }} · {{ row.name }} · {{ money(Math.abs(row.amount)) }}</p>

      <template v-if="readOnly">
        <ul class="space-y-1 text-sm t-text" data-testid="editor-readonly">
          <li v-for="l in row.lines" :key="l.id" class="tabular-nums">
            {{ lineSummary(l, names) }} · {{ money(Math.abs(l.amount)) }}<template v-if="l.note"> · {{ l.note }}</template>
          </li>
          <li v-if="!row.lines.length" class="t-text-muted">Not labelled.</li>
        </ul>
        <p v-if="readOnlyWhy" class="text-sm t-text-muted" data-testid="editor-why">{{ readOnlyWhy }}</p>
      </template>

      <template v-else>
        <fieldset v-for="(l, i) in lines" :key="l.key" class="space-y-3" :class="i ? 'border-t pt-3' : ''" :data-line="i">
          <legend class="sr-only">Line {{ i + 1 }}</legend>
          <div class="grid gap-3" :class="narrow ? '' : 'sm:grid-cols-2 lg:grid-cols-4'">
            <div class="space-y-1">
              <Label :for="`${id}-kind-${l.key}`">What it is</Label>
              <select :id="`${id}-kind-${l.key}`" v-model="l.kind" :class="selectClass" data-field="kind" @change="setKind(l)">
                <option v-for="k in kinds" :key="k" :value="k">{{ kindLabel(k) }}</option>
              </select>
            </div>
            <div v-if="HOME_KINDS.has(l.kind)" class="space-y-1" data-field="home">
              <Label :for="`${id}-home-${l.key}`">{{ l.category === "assessment" && l.kind === "owner_payment" ? "Home (can be left empty)" : "Home" }}</Label>
              <AppCombobox :id="`${id}-home-${l.key}`" v-model="l.unit" :options="unitOptions" placeholder="Search homes" empty-text="No home matches." class="w-full" />
              <p v-if="oneSender" class="text-xs t-text-muted" data-testid="remembered-note">Remembered: later payments from this sender will be suggested for this home.</p>
            </div>
            <div v-if="l.kind === 'expense'" class="space-y-1">
              <Label :for="`${id}-cat-${l.key}`">Category</Label>
              <select :id="`${id}-cat-${l.key}`" v-model="l.category" :class="selectClass" data-field="category" @change="setCategory(l)">
                <option value="">Choose a category</option>
                <option v-for="c in EXPENSE_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
              </select>
            </div>
            <div v-if="l.kind === 'owner_payment'" class="space-y-1">
              <Label :for="`${id}-cat-${l.key}`">Category</Label>
              <select :id="`${id}-cat-${l.key}`" v-model="l.category" :class="selectClass" data-field="category">
                <option value="">Not said</option>
                <option v-for="c in OWNER_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
              </select>
            </div>
            <div v-if="takesLoan(l)" class="space-y-1">
              <Label :for="`${id}-loan-${l.key}`">{{ l.kind === "expense" ? "Loan (optional)" : "Loan" }}</Label>
              <select :id="`${id}-loan-${l.key}`" :value="l.loan" :class="selectClass" data-field="loan" @change="setLoan(l, ($event.target as HTMLSelectElement).value)">
                <option value="">{{ l.kind === "expense" ? "None" : "Choose the loan" }}</option>
                <option v-for="x in loans" :key="x.id" :value="x.id">{{ x.name }}</option>
              </select>
            </div>
            <div v-if="year.fundsOn && takesFund(l.kind)" class="space-y-1">
              <Label :for="`${id}-fund-${l.key}`">Fund</Label>
              <select :id="`${id}-fund-${l.key}`" v-model="l.fund" :class="selectClass" data-field="fund">
                <option value="">{{ l.kind === "owner_payment" ? "No fund" : "The account's fund" }}</option>
                <option v-for="f in year.funds" :key="f.id" :value="f.id">{{ f.name }}</option>
              </select>
              <p v-if="bulk" class="text-xs t-text-muted" data-testid="fund-note">
                {{ l.fund ? `Every row goes to ${names.fund(l.fund)}.` : l.kind === "owner_payment" ? "No fund is set on any row." : "Each row keeps its own account's fund." }}
              </p>
            </div>
            <!-- Enter in the search is not a save. -->
            <div v-if="l.kind === 'expense' && year.canAddVendors && orgId" class="space-y-1" data-field="vendor" @keydown.enter.prevent.stop>
              <Label :for="`${id}-vendor-${l.key}`">Vendor (optional)</Label>
              <VendorsPicker
                :org-id="orgId"
                :input-id="`${id}-vendor-${l.key}`"
                :model-value="l.vendor || null"
                :label="l.vendor ? names.vendor(l.vendor) : ''"
                :offer="vendorOffer"
                :category="vendorCategory(l)"
                @update:model-value="l.vendor = $event ?? ''"
                @picked="picked(l, $event)"
              />
              <p v-if="!l.vendor" class="text-xs t-text-muted" data-testid="vendor-none">No vendor chosen yet.</p>
            </div>
            <div v-else-if="l.kind === 'expense' && year.vendors.length" class="space-y-1">
              <Label :for="`${id}-vendor-${l.key}`">Vendor (optional)</Label>
              <select :id="`${id}-vendor-${l.key}`" v-model="l.vendor" :class="selectClass">
                <option value="">None</option>
                <option v-for="v in year.vendors" :key="v.id" :value="v.id">{{ v.name }}</option>
              </select>
            </div>
            <div v-if="!bulk" class="space-y-1">
              <Label :for="`${id}-amount-${l.key}`">Amount</Label>
              <AppInput :id="`${id}-amount-${l.key}`" :model-value="l.amount" inputmode="decimal" data-field="amount" @update:model-value="setAmount(l, String($event))" />
            </div>
          </div>

          <CoversMonths
            v-if="!bulk && l.kind === 'expense' && !moneyIn"
            :from="l.months[0]?.month ?? ''"
            :to="l.months.at(-1)?.month ?? ''"
            :cents="lineCents(l)"
            :paid="row.date.slice(0, 7)"
            @change="(from, to) => setMonths(l, monthsFromTo(from, to))"
          />
          <div v-else-if="!bulk && choices(l).length + l.months.length" class="space-y-2">
            <ul v-if="l.months.length" class="flex flex-wrap gap-2">
              <li v-for="m in l.months" :key="m.month" class="flex items-center gap-1" :data-month="m.month">
                <span class="text-sm t-text">{{ monthLabel(m.month) }}</span>
                <AppInput v-model="m.amount" inputmode="decimal" class="w-24" :aria-label="`Amount for ${monthLabel(m.month)}`" />
                <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove ${monthLabel(m.month)}`" @click="setMonths(l, l.months.filter((x) => x !== m).map((x) => x.month))">
                  <Icon name="lucide:x" class="w-4 h-4" />
                </AppButton>
              </li>
            </ul>
            <select :aria-label="'Add a month'" :class="[selectClass, 'sm:w-48']" data-testid="add-month" @change="addMonth(l, $event)">
              <option value="">{{ l.months.length ? "Add another month" : "Add a month" }}</option>
              <option v-for="m in choices(l)" :key="m" :value="m">{{ monthLabel(m) }}</option>
            </select>
          </div>

          <div class="flex items-end gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <Label :for="`${id}-note-${l.key}`">{{ l.kind === "not_ours" || l.kind === "other_income" ? "Note (needed)" : "Note (optional)" }}</Label>
              <AppInput :id="`${id}-note-${l.key}`" v-model="l.note" maxlength="500" data-field="note" />
            </div>
            <AppButton v-if="lines.length > 1" type="button" size="sm" variant="ghost" :aria-label="`Remove line ${i + 1}`" @click="removeLine(l.key)">Remove</AppButton>
          </div>
        </fieldset>

        <p v-if="bulk" class="text-sm t-text-muted">{{ rows.length === 1 ? "The row gets" : `Each of the ${rows.length} rows gets` }} this as one line, for its whole amount.</p>
        <div v-else class="flex flex-wrap items-center gap-2">
          <AppButton type="button" size="sm" variant="ghost" data-testid="add-line" @click="addLine">Add Line</AppButton>
          <AppButton v-if="acrossHomes" type="button" size="sm" variant="ghost" data-testid="add-home" @click="addHome">Add a Home</AppButton>
          <AppButton v-if="acrossHomes && lines.length > 1" type="button" size="sm" variant="ghost" data-testid="split-evenly" @click="splitEvenly">Split Evenly</AppButton>
        </div>
      </template>

      <p v-if="refusal || serverError" role="alert" class="text-sm text-destructive" data-testid="editor-error">{{ refusal || serverError }}</p>
    </form>

    <div v-if="!sheet && !readOnly" class="flex flex-wrap items-center justify-end gap-2 pt-3" :class="narrow || docked ? 'sticky bottom-0 z-10 bg-card pb-1' : ''">
      <span v-if="!bulk" class="mr-auto text-sm tabular-nums" :class="left ? 'text-warning' : 't-text-muted'" data-testid="editor-left">{{ leftText }}</span>
      <AppButton v-if="!bulk && !suggest && row.lines.length" type="button" variant="ghost" size="sm" :saving="clearing" saving-label="Clearing…" data-testid="editor-clear" @click="emit('clear')">Clear Label</AppButton>
      <AppButton type="button" variant="outline" size="sm" @click="emit('close')">Cancel</AppButton>
      <AppButton type="button" size="sm" :saving="saving" data-testid="editor-save" @click="submit(false)">{{ suggest ? "Suggest Lines" : "Save Lines" }}</AppButton>
    </div>

    <template v-if="sheet && !readOnly" #footer>
      <div class="w-full space-y-2">
        <p v-if="!bulk" class="text-sm tabular-nums" :class="left ? 'text-warning' : 't-text-muted'" data-testid="editor-left">{{ leftText }}</p>
        <div class="flex justify-end gap-2">
          <AppButton v-if="!bulk && !suggest && row.lines.length" type="button" variant="ghost" :saving="clearing" saving-label="Clearing…" data-testid="editor-clear" @click="emit('clear')">Clear Label</AppButton>
          <AppButton type="submit" :form="`pb-lines-${id}`" :saving="saving" data-testid="editor-save">{{ suggest ? "Suggest Lines" : "Save Lines" }}</AppButton>
        </div>
      </div>
    </template>
  </component>
</template>
