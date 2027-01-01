<script setup lang="ts">
/** Record for a Loan: a bank row after the books start (docs/plan-loan-tracking.md §4.5). */
import { failureReason } from "#core/shared/failure-reason";
import type { LoanList } from "#core/server/utils/loans";
import type { BankRow } from "./bank";
import { cents, selectClass } from "~/components/Finances/Loan/words";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ orgId: string; row: BankRow | null }>();
const emit = defineEmits<{ done: [] }>();

const saving = useSaving();
const error = ref("");
const ask = ref("");
const loans = ref<LoanList["loans"]>([]);
const loading = ref(false);
const form = reactive({ loan: "", interest: "", fee: "", early: false });

const amount = computed(() => Math.round((props.row?.amount ?? 0) * 100));
const moneyIn = computed(() => amount.value > 0);
const principal = computed(() => Math.abs(amount.value) - Math.round(Number(form.interest || 0) * 100) - Math.round(Number(form.fee || 0) * 100));
const loan = computed(() => loans.value.find((l) => l.id === form.loan) ?? null);

watch(open, async (now) => {
  if (!now) return;
  Object.assign(form, { loan: "", interest: "", fee: "", early: false });
  error.value = "";
  ask.value = "";
  loading.value = true;
  try {
    const r = await $fetch<LoanList>("/api/org/loans", { query: { orgId: props.orgId } });
    loans.value = r.loans;
    if (r.loans.length === 1) form.loan = r.loans[0]!.id;
  } catch (e) {
    error.value = failureReason(e, "Your loans didn't load.");
  } finally {
    loading.value = false;
  }
}, { immediate: true });

// The interest is filled in only when the row is the payment that is due.
watch(loan, (l) => {
  const next = l?.next;
  form.interest = !moneyIn.value && next?.interest != null && next.total === Math.abs(amount.value) ? String(next.interest / 100) : "";
});
watch(() => form.early, (early) => {
  if (early) form.interest = "";
});

const ready = computed(() => !!form.loan && principal.value >= 0 && (moneyIn.value || form.early || String(form.interest) !== ""));
watch(() => form.loan, () => (ask.value = ""));

async function save(confirmed = false) {
  if (!ready.value || !props.row) return;
  error.value = "";
  const id = props.row.id;
  await saving.run("record", async () => {
    try {
      const { interest, fee, early } = form;
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(id)}/record-loan`, { method: "POST", body: { orgId: props.orgId, loan: form.loan, confirmed, ...(moneyIn.value ? {} : { interest, fee, early }) } });
      open.value = false;
      emit("done");
    } catch (e) {
      const data = (e as { data?: { data?: { code?: string } } }).data?.data;
      if (data?.code === "maybe_on_loan") ask.value = failureReason(e, "Is it this one?");
      else error.value = failureReason(e, "That didn't save.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Record for a Loan" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="bank-loan-sheet" @submit.prevent="save()">
      <p class="type-meta">{{ moneyIn ? "Loan money received" : "Paid to the lender" }}: {{ cents(Math.abs(amount)) }}</p>
      <div v-if="loading" class="flex justify-center py-4"><span class="spinner-ios" role="status" aria-label="Loading your loans" /></div>
      <template v-else>
        <label class="block text-sm space-y-1.5">Which loan
          <select v-model="form.loan" :class="selectClass" data-testid="bank-loan-pick">
            <option value="" disabled>Choose the loan</option>
            <option v-for="l in loans" :key="l.id" :value="l.id">{{ l.title }}</option>
          </select>
        </label>
        <template v-if="!moneyIn">
          <label class="flex gap-2 text-sm"><input v-model="form.early" type="checkbox" data-testid="bank-loan-early" /> This was paid early</label>
          <p v-if="form.early && loan?.earlyNote" class="text-sm" role="note">{{ loan.earlyNote }}</p>
          <label class="block text-sm space-y-1.5">Interest, from the lender<Input v-model="form.interest" type="number" step="0.01" min="0" data-testid="bank-loan-interest" /></label>
          <label class="block text-sm space-y-1.5">Fee<Input v-model="form.fee" type="number" step="0.01" min="0" data-testid="bank-loan-fee" /></label>
          <p class="type-meta" data-testid="bank-loan-principal">{{ ready || !form.loan ? `Principal (what you borrowed) is the rest: ${cents(principal)}` : "Give the interest, or 0 if there was none." }}</p>
        </template>
        <p v-if="!loans.length && !error" class="text-sm">Add the loan on Finances, under Bank Loans, first.</p>
      </template>
      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="bank-loan-error">{{ error }}</p>
      <div v-if="ask" class="text-sm space-y-2" role="alert">
        <p>{{ ask }} If it is, undo that entry on the loan first.</p>
        <AppButton type="button" variant="outline" data-testid="bank-loan-not-that-one" @click="save(true)">No, Record It</AppButton>
      </div>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is('record')" :disabled="!ready" data-testid="bank-loan-save">Save</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
