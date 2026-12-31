<!--
  The split preview (docs/plan-loan-tracking.md §4.3, §4.4): what each row
  becomes, oldest first, and where the figures came from. A person can change
  the interest; principal is always the rest. A row the app cannot split is
  left until someone gives its interest. Nothing is saved until Label.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import type { LoanSplitPreview } from "#core/server/utils/loan-split";
import { cents, day } from "./words";

const props = defineProps<{
  orgId: string;
  loanId: string;
  /** The rows asked about; left out for every payment still to split. */
  rowIds?: string[];
  label: (rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }>) => Promise<boolean>;
  saving?: boolean;
}>();

const data = ref<LoanSplitPreview | null>(null);
const error = ref("");
/** Interest a person typed, in dollars, by row. */
const typed = ref<Record<string, string>>({});
const changing = ref(new Set<string>());

let asked = 0;
async function load() {
  const mine = ++asked;
  error.value = "";
  try {
    const got = await $fetch<LoanSplitPreview>(`/api/org/loans/${props.loanId}/split`, {
      method: "POST",
      body: { orgId: props.orgId, rowIds: props.rowIds, interest: typed.value },
    });
    if (mine === asked) data.value = got;
  } catch (e) {
    if (mine === asked) error.value = failureReason(e, "Couldn't work out the split.");
  }
}
watch(() => [props.loanId, props.rowIds?.join()].join("|"), () => {
  typed.value = {};
  changing.value = new Set();
  data.value = null;
  load();
}, { immediate: true });

const ready = computed(() => (data.value?.rows ?? []).filter((r) => r.lines.length));
const total = (key: "interest" | "principal") => ready.value.reduce((s, r) => s + (r[key] ?? 0), 0);
const what = computed(() => (ready.value.every((r) => r.draw) ? "Deposit" : ready.value.some((r) => r.draw) ? "Row" : "Payment"));
const count = computed(() => `${ready.value.length} ${what.value}${ready.value.length === 1 ? "" : "s"}`);

const change = (id: string) => (changing.value = new Set([...changing.value, id]));
function setInterest(id: string, value: string) {
  const next = { ...typed.value };
  if (value.trim()) next[id] = value.trim();
  else delete next[id];
  typed.value = next;
  load();
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

async function confirm() {
  if (!ready.value.length || props.saving) return;
  if (await props.label(ready.value.map((r) => ({ rowId: r.rowId, lines: r.lines })))) await load();
}
const id = useId();
</script>

<template>
  <div class="space-y-2" data-testid="loan-split-preview">
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <p v-else-if="!data" class="text-sm t-text-muted" role="status">Working it out…</p>
    <template v-else>
      <p class="text-sm t-text">
        {{ data.rows.length ? "Oldest first. Only the interest is spending. Principal (what you borrowed) is not. Loan money received is not income. Nothing is saved until you confirm." : "No payment is left to label." }}
      </p>
      <ul v-if="data.rows.length" class="max-h-96 divide-y overflow-y-auto rounded-xl border text-sm tabular-nums">
        <li v-for="r in data.rows" :key="r.rowId" class="space-y-1 px-3 py-2" data-testid="split-row">
          <span class="block break-words t-text">{{ day(r.date) }} · {{ r.name }} · {{ r.amount > 0 ? "+" : "−" }}{{ cents(Math.abs(r.amount)) }}</span>
          <template v-if="r.draw">
            <span class="block t-text-muted">Loan money received<template v-if="r.owedAfter != null"> · Owed after: {{ cents(r.owedAfter) }}</template></span>
          </template>
          <template v-else-if="r.lines.length">
            <span class="block t-text">{{ cents(r.interest!) }} interest, {{ cents(r.principal!) }} principal</span>
            <span class="block text-xs t-text-muted">{{ r.source }}</span>
          </template>
          <span v-else-if="r.left === 'earlier_unlabelled'" class="block t-text-muted">Label {{ day(r.first) }} first.</span>
          <template v-else-if="r.left === 'odd_amount'">
            <span class="block t-text-muted">This is not the expected payment, so it is left as it is.</span>
            <AppButton size="sm" variant="outline" data-testid="split-paydown" @click="setInterest(r.rowId, '0')">An early paydown?</AppButton>
          </template>
          <span v-else class="block t-text-muted">Needs its interest amount.</span>

          <template v-if="!r.draw && r.left !== 'earlier_unlabelled'">
            <div v-if="changing.has(r.rowId) || r.left === 'not_known'" class="max-w-48 space-y-1">
              <Label :for="`${id}-${r.rowId}`">Interest, from the lender</Label>
              <AppInput :id="`${id}-${r.rowId}`" :model-value="typed[r.rowId] ?? ''" type="text" inputmode="decimal" data-testid="split-interest" @change="setInterest(r.rowId, ($event.target as HTMLInputElement).value)" />
            </div>
            <AppButton v-else-if="r.lines.length" size="sm" variant="link" class="h-auto p-0" @click="change(r.rowId)">Change the Interest</AppButton>
          </template>
        </li>
      </ul>
      <p v-if="data.closedYears.length" class="text-sm t-text" data-testid="split-closed">Payments in {{ data.closedYears.join(", ") }} are left as they are: that year is closed. Reopen it first.</p>
      <p v-if="data.sharedMonths.length" class="text-sm t-text" data-testid="split-shared">Payments in {{ data.sharedMonths.map(monthName).join(", ") }} are left as they are: owners can see those months. Take the sharing back in Past Years, label them, then share again.</p>
      <p v-if="total('interest') || total('principal')" class="text-sm t-text tabular-nums">{{ cents(total("interest")) }} goes to Loan interest. {{ cents(total("principal")) }} is principal, not counted as spending.</p>
      <AppButton v-if="ready.length" size="sm" :saving="saving" data-testid="split-confirm" @click="confirm">Label {{ count }}</AppButton>
    </template>
  </div>
</template>
