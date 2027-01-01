<!--
  BudgetTable — one budget's lines (docs/plan-finance-dashboard.md §5a): money
  in and money out, the year and per month. Editing shows every category; a
  line left empty is not budgeted, and "By month" takes twelve typed months for
  an uneven one (the year is then their sum). Saving is the parent's.
-->
<script setup lang="ts">
import { lineMonths, type BudgetKind, type BudgetLine } from "#core/shared/finance/budget";
import { EXPENSE_CATEGORIES, INCOME_GROUPS } from "#core/shared/finance/categories";

const props = defineProps<{
  lines: BudgetLine[];
  /** The fiscal year's first month, 1–12: months are typed and shown in that order. */
  startMonth: number;
  editing: boolean;
  saving?: boolean;
  /** Under "Bank and processing fees": the estimate's sentence; `use` is the figure it offers to set (§7.2). */
  feeNote?: { sentence: string; use: number | null } | null;
  /** Payments that cover many months: a sentence each under their category. */
  prepaid?: Array<{ category: string; note: string }>;
}>();
const emit = defineEmits<{ save: [lines: BudgetLine[]]; cancel: []; use: [amount: number] }>();

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const months = computed(() => Array.from({ length: 12 }, (_, i) => SHORT[(props.startMonth - 1 + i) % 12]!));

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);

const SECTIONS: Array<{ kind: BudgetKind; title: string; total: string; rows: ReadonlyArray<{ key: string; label: string }> }> = [
  { kind: "income", title: "Money in", total: "Total in", rows: INCOME_GROUPS },
  { kind: "expense", title: "Money out", total: "Total out", rows: EXPENSE_CATEGORIES },
];

const notesOf = (kind: BudgetKind, category: string) => (kind === "expense" ? (props.prepaid ?? []).filter((p) => p.category === category) : []);
const isFeeLine = (kind: BudgetKind, category: string) => kind === "expense" && category === "bank_fees";
/** The offer, while the line (typed or saved) says something else. */
function offered(): number | null {
  const use = props.feeNote?.use;
  if (use == null) return null;
  const f = props.editing ? form.value["expense:bank_fees"] : null;
  const now = f ? (f.months ? sum(f.months) : parse(f.amount)) : (lineOf("expense", "bank_fees")?.amount ?? 0);
  return now === use ? null : use;
}
function useEstimate(amount: number) {
  const f = form.value["expense:bank_fees"];
  if (!props.editing || !f) return emit("use", amount);
  f.months = null;
  f.amount = String(amount);
}

const lineOf = (kind: BudgetKind, category: string) => props.lines.find((l) => l.kind === kind && l.category === category) ?? null;

/** "$2,500" for an even line; the months that carry it for an uneven one. */
function perMonth(line: BudgetLine): string {
  const all = lineMonths(line);
  if (!line.months) return money(all[0]!);
  const used = all.map((v, i) => ({ v, i })).filter((m) => m.v);
  return used.length > 4 ? "Varies by month" : used.map((m) => `${months.value[m.i]} ${money(m.v)}`).join(" · ");
}

const total = (kind: BudgetKind) => props.lines.filter((l) => l.kind === kind).reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100;

// ── Editing ────────────────────────────────────────────────────────────────

interface Field {
  amount: string;
  /** Twelve typed months, or null for an even spread. */
  months: string[] | null;
}
const form = ref<Record<string, Field>>({});
const error = ref("");
const keyOf = (kind: BudgetKind, category: string) => `${kind}:${category}`;

watch(
  () => props.editing,
  (on) => {
    if (!on) return;
    error.value = "";
    form.value = Object.fromEntries(
      SECTIONS.flatMap((s) =>
        s.rows.map((r) => {
          const line = lineOf(s.kind, r.key);
          return [keyOf(s.kind, r.key), { amount: line ? String(line.amount) : "", months: line?.months ? line.months.map((v) => (v ? String(v) : "")) : null }];
        })
      )
    );
  },
  { immediate: true }
);

/** "$1,200.50" → 1200.5; empty → 0; anything else → NaN. */
function parse(text: string): number {
  const t = String(text ?? "").replace(/[$,\s]/g, "");
  if (!t) return 0;
  return /^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(t) ? Number(t) : NaN;
}
const sum = (list: string[]) => list.reduce((s, v) => s + Math.round((parse(v) || 0) * 100), 0) / 100;

function toggleMonths(key: string) {
  const f = form.value[key]!;
  if (f.months) {
    f.amount = sum(f.months) ? String(sum(f.months)) : "";
    f.months = null;
    return;
  }
  const year = parse(f.amount) || 0;
  f.months = year ? lineMonths({ amount: year }).map(String) : Array(12).fill("");
}

const formTotal = (kind: BudgetKind) =>
  Object.entries(form.value)
    .filter(([key]) => key.startsWith(`${kind}:`))
    .reduce((s, [, f]) => s + Math.round((f.months ? sum(f.months) : parse(f.amount) || 0) * 100), 0) / 100;

function save() {
  error.value = "";
  const out: BudgetLine[] = [];
  for (const s of SECTIONS) {
    for (const r of s.rows) {
      const f = form.value[keyOf(s.kind, r.key)]!;
      const typed = f.months?.map(parse) ?? null;
      const amount = typed ? sum(f.months!) : parse(f.amount);
      if (Number.isNaN(amount) || typed?.some(Number.isNaN)) {
        error.value = `${r.label}: use a number, such as 1200 or 1,200.50.`;
        return;
      }
      if (amount > 0) out.push({ kind: s.kind, category: r.key, amount, months: typed });
    }
  }
  emit("save", out);
}
</script>

<template>
  <form novalidate data-testid="budget-table" @submit.prevent="save">
    <section v-for="s in SECTIONS" :key="s.kind" :aria-label="s.title" class="pb-4">
      <div class="flex items-baseline gap-3 border-b pb-1">
        <h2 class="type-card t-text flex-1">{{ s.title }}</h2>
        <span class="type-micro t-text-muted w-28 text-right">Year</span>
        <span class="type-micro t-text-muted w-24 sm:w-64 text-right">{{ editing ? "" : "Per month" }}</span>
      </div>

      <ul class="divide-y">
        <template v-for="r in s.rows" :key="r.key">
          <li v-if="!editing && lineOf(s.kind, r.key)" class="flex flex-wrap items-baseline gap-x-3 py-2 text-sm" :data-line="`${s.kind}:${r.key}`">
            <span class="t-text flex-1 min-w-0">{{ r.label }}</span>
            <span class="t-text w-28 text-right tabular-nums">{{ money(lineOf(s.kind, r.key)!.amount) }}</span>
            <span class="t-text-muted w-24 sm:w-64 text-right tabular-nums">{{ perMonth(lineOf(s.kind, r.key)!) }}</span>
            <p v-for="n in notesOf(s.kind, r.key)" :key="n.note" class="type-meta t-text-muted w-full pt-1" data-testid="budget-prepaid">{{ n.note }}</p>
            <p v-if="isFeeLine(s.kind, r.key) && feeNote" class="type-meta t-text-muted w-full pt-1" data-testid="budget-fee-note">
              {{ feeNote.sentence }}
              <AppButton v-if="offered() != null" type="button" variant="link" size="sm" class="h-auto p-0 align-baseline underline" :disabled="saving" data-testid="budget-fee-use" @click="useEstimate(offered()!)">
                Use {{ money(offered()!) }}
              </AppButton>
            </p>
          </li>

          <li v-else-if="editing && form[`${s.kind}:${r.key}`]" class="py-2" :data-line="`${s.kind}:${r.key}`">
            <div class="flex items-center gap-3">
              <label :for="`budget-${s.kind}-${r.key}`" class="t-text text-sm flex-1 min-w-0">{{ r.label }}</label>
              <AppInput
                :id="`budget-${s.kind}-${r.key}`"
                :model-value="form[`${s.kind}:${r.key}`]!.months ? String(sum(form[`${s.kind}:${r.key}`]!.months!)) : form[`${s.kind}:${r.key}`]!.amount"
                :disabled="!!form[`${s.kind}:${r.key}`]!.months"
                inputmode="decimal"
                placeholder="0"
                class="w-28 text-right tabular-nums"
                @update:model-value="form[`${s.kind}:${r.key}`]!.amount = String($event)"
              />
              <span class="w-24 sm:w-64 text-right">
                <AppButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  :aria-expanded="!!form[`${s.kind}:${r.key}`]!.months"
                  :aria-label="`${form[`${s.kind}:${r.key}`]!.months ? 'Spread evenly' : 'By month'}: ${r.label}`"
                  @click="toggleMonths(`${s.kind}:${r.key}`)"
                >
                  {{ form[`${s.kind}:${r.key}`]!.months ? "Even" : "By month" }}
                </AppButton>
              </span>
            </div>
            <div v-if="form[`${s.kind}:${r.key}`]!.months" class="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2">
              <label v-for="(m, i) in months" :key="m" class="space-y-1">
                <span class="type-micro t-text-muted">{{ m }}</span>
                <AppInput
                  :model-value="form[`${s.kind}:${r.key}`]!.months![i]"
                  :aria-label="`${r.label}, ${m}`"
                  inputmode="decimal"
                  placeholder="0"
                  class="text-right tabular-nums"
                  @update:model-value="form[`${s.kind}:${r.key}`]!.months![i] = String($event)"
                />
              </label>
            </div>
            <p v-for="n in notesOf(s.kind, r.key)" :key="n.note" class="type-meta t-text-muted w-full pt-1" data-testid="budget-prepaid">{{ n.note }}</p>
            <p v-if="isFeeLine(s.kind, r.key) && feeNote" class="type-meta t-text-muted w-full pt-1" data-testid="budget-fee-note">
              {{ feeNote.sentence }}
              <AppButton v-if="offered() != null" type="button" variant="link" size="sm" class="h-auto p-0 align-baseline underline" :disabled="saving" data-testid="budget-fee-use" @click="useEstimate(offered()!)">
                Use {{ money(offered()!) }}
              </AppButton>
            </p>
          </li>
        </template>
        <li v-if="!editing && !lines.some((l) => l.kind === s.kind)" class="py-2 text-sm t-text-muted">Nothing budgeted.</li>
      </ul>

      <div class="flex items-baseline gap-3 border-t pt-2 text-sm font-semibold" :data-total="s.kind">
        <span class="t-text flex-1">{{ s.total }}</span>
        <span class="t-text w-28 text-right tabular-nums">{{ money(editing ? formTotal(s.kind) : total(s.kind)) }}</span>
        <span class="w-24 sm:w-64" />
      </div>
    </section>

    <template v-if="editing">
      <p v-if="error" role="alert" class="text-sm text-destructive pb-2">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="emit('cancel')">Cancel</AppButton>
        <AppButton type="submit" :saving="saving" data-testid="budget-save">Save</AppButton>
      </div>
    </template>
  </form>
</template>
