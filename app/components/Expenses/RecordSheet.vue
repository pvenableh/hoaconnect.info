<!--
  ExpensesRecordSheet — an expense's record on a phone (docs/plan-ux-rollout.md
  W10.4, 2.9 "Tables"): what a phone row leaves out (category, project, the
  description and notes, who entered and who paid it, the paid reference, the
  approval) and the row's actions, exactly as the server's `row.actions`
  names them. Picking one closes the sheet and emits `act`; the page runs it,
  with its confirm, so nothing writes from here.
-->
<script setup lang="ts">
import type { ExpenseRow } from "#core/app/composables/useExpenses";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import { expenseVerbs, type ExpenseVerbKey } from "./RowMore.vue";

type Tone = "neutral" | "good" | "warn" | "bad" | "info";

const props = defineProps<{
  expense: ExpenseRow | null;
  statusLabel?: string;
  tone?: Tone;
  categoryLabel?: string;
  projectName?: string | null;
  approval?: string | null;
  receiptUrl?: string | null;
  busy?: boolean;
}>();
const emit = defineEmits<{ "update:expense": [value: ExpenseRow | null]; act: [verb: ExpenseVerbKey, row: ExpenseRow] }>();

const open = computed({
  get: () => props.expense !== null,
  set: (v: boolean) => {
    if (!v) emit("update:expense", null);
  },
});

const currency = (v?: number | null) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
const fdate = (d?: string | null) => (d ? formatCalendarDay(calendarDayOf(d)) : "");

const facts = computed(() => {
  const e = props.expense;
  if (!e) return [];
  const paid = e.status === "paid" || !!e.paid_date;
  return [
    { label: "Vendor", value: e.vendor || "" },
    { label: "Date", value: fdate(e.expense_date) },
    { label: "Category", value: props.categoryLabel || "" },
    { label: "Project", value: props.projectName || "" },
    { label: "Description", value: e.description || "" },
    { label: "Notes", value: e.notes || "" },
    { label: "Entered by", value: e.entered_by_name || "" },
    { label: "Paid on", value: paid ? fdate(e.paid_date) : "" },
    { label: "Reference", value: e.paid_reference || "" },
    { label: "Paid by", value: e.paid_by_name || "" },
    { label: "Void reason", value: e.void_reason || "" },
  ].filter((f) => f.value);
});

const verbs = computed(() => (props.expense ? expenseVerbs(props.expense) : []));

const act = (key: ExpenseVerbKey) => {
  const row = props.expense;
  if (!row) return;
  open.value = false;
  emit("act", key, row);
};
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="expense?.title" size="sm" :confirm-discard="false">
    <div v-if="expense" class="grid gap-4 py-4" data-testid="expense-record">
      <div class="flex items-baseline justify-between gap-3">
        <AppStatusDot :tone="tone ?? 'neutral'" :label="statusLabel ?? String(expense.status ?? '')" />
        <span class="type-section tabular-nums t-text">{{ currency(expense.amount) }}</span>
      </div>
      <p v-if="approval" class="type-meta t-text-muted">{{ approval }}</p>
      <p v-if="expense.void_pending" class="type-meta t-text-muted">Void awaiting approval</p>
      <p v-if="expense.paid_without_approval" class="rounded-lg bg-warning/10 p-3 type-meta text-warning">
        Paid before approval
      </p>
      <dl class="grid gap-3">
        <div v-for="f in facts" :key="f.label" class="grid gap-0.5" :data-fact="f.label">
          <dt class="type-meta t-text-muted">{{ f.label }}</dt>
          <dd class="t-text">{{ f.value }}</dd>
        </div>
      </dl>
      <AppButton v-if="receiptUrl" as="a" variant="outline" :href="receiptUrl" target="_blank" rel="noopener" data-verb="receipt">
        <Icon name="lucide:paperclip" class="size-4" />
        View receipt
      </AppButton>
    </div>
    <template v-if="verbs.length" #footer>
      <AppButton
        v-for="v in verbs"
        :key="v.key"
        type="button"
        :variant="v.danger ? 'outline' : v.key === verbs[0]?.key ? 'default' : 'outline'"
        :class="v.danger ? 'text-destructive' : ''"
        :disabled="busy"
        :data-verb="v.key"
        @click="act(v.key)"
      >
        <Icon :name="v.icon" class="size-4" />
        {{ v.label }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
