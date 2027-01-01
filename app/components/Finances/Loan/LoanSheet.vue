<script setup lang="ts">
/**
 * Add a loan in four steps, only the first required (docs/plan-loan-tracking.md
 * §6.3). With `loan`, changes what was said in steps 1, 2 (the start) and 4.
 */
import { failureReason } from "#core/shared/failure-reason";
import { levelPayment } from "#core/shared/loans/interest";
import type { LoanList, LoanView } from "#core/server/utils/loans";
import { cents, selectClass } from "./words";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ orgId: string; options: LoanList["options"]; loan?: LoanView | null;
  /** Rereads what the page shows. The sheet says "Saving…" until it is done. */
  reread?: () => Promise<unknown>;
}>();
const emit = defineEmits<{ saved: [id: string] }>();

const STEPS = ["What is it for, and who lent it?", "How much was borrowed?", "The rate and payments now", "Promises to the bank"];
const step = ref(0);
const saving = useSaving();
const error = ref("");
const clientKey = ref("");
const blank = () => ({
  title: "", purpose: "", lender: "", loan_mask: "", fund: "", start_date: "",
  how: "limit" as "limit" | "one" | "unknown", credit_limit: "", draw_until: "", draws: [{ date: "", principal: "" }], opening_owed: "", opening_owed_on: "",
  rate: "", from_date: "", pays: "equal", payment: "", first_due: "", last_due: "", final_payment: "", day_count: "month", pay_from: "",
  deposit_required: "", deposit_accounts: [] as string[], deposit_note: "", autopay_required: false, assessments_pledged: false, early_note: "", rate_if_broken: "",
});
const form = reactive(blank());
const dollars = (c: number | null) => (c == null ? "" : String(c / 100));

watch(open, (now) => {
  if (!now) return;
  step.value = 0;
  error.value = "";
  clientKey.value = crypto.randomUUID();
  Object.assign(form, blank());
  const l = props.loan;
  if (l) {
    Object.assign(form, {
      title: l.title, purpose: l.purpose ?? "", lender: l.lender?.id ?? "", loan_mask: l.loanMask ?? "", fund: l.fund?.id ?? "", start_date: l.startDate,
      how: l.openingOwedOn ? "unknown" : "limit", credit_limit: dollars(l.creditLimit), draw_until: l.drawUntil ?? "", opening_owed: dollars(l.openingOwed), opening_owed_on: l.openingOwedOn ?? "",
      pay_from: l.payFrom ?? "", deposit_required: dollars(l.depositRequired), deposit_accounts: [...l.depositAccounts], deposit_note: l.depositNote ?? "",
      autopay_required: l.autopayRequired, assessments_pledged: l.assessmentsPledged, early_note: l.earlyNote ?? "", rate_if_broken: l.rateIfBroken ?? "",
    });
  }
}, { immediate: true });

// Rates and draws are changed from the loan's page once it exists.
const steps = computed(() => (props.loan ? [0, 1, 3] : [0, 1, 2, 3]));
const at = computed(() => steps.value[step.value]!);
const last = computed(() => step.value === steps.value.length - 1);
const ready = computed(() => !!form.title.trim() && !!form.start_date);

/** The lender's figure is accepted; this only says when it is far from the worked-out one (§5.3). */
const paymentNote = computed(() => {
  if (form.pays !== "equal" || !form.payment || !form.rate || !form.first_due || !form.last_due) return "";
  const [fy, fm] = form.first_due.split("-").map(Number);
  const [ly, lm] = form.last_due.split("-").map(Number);
  const borrowed = form.how === "unknown" ? Number(form.opening_owed) : form.draws.reduce((s, d) => s + Number(d.principal || 0), 0);
  const worked = levelPayment(Math.round(borrowed * 100), Number(form.rate), (ly! - fy!) * 12 + (lm! - fm!) + 1);
  return worked != null && Math.abs(worked - Math.round(Number(form.payment) * 100)) > 100
    ? `HOA Connect works this out as about ${cents(worked)}. Your figure is kept.`
    : "";
});

async function save() {
  if (!ready.value) return;
  error.value = "";
  const { how, draws, rate, from_date, pays, payment, first_due, last_due, final_payment, day_count, ...record } = form;
  const body: Record<string, unknown> = {
    orgId: props.orgId,
    ...record,
    opening_owed: how === "unknown" ? record.opening_owed : "",
    opening_owed_on: how === "unknown" ? record.opening_owed_on : "",
  };
  if (!props.loan) {
    body.clientKey = clientKey.value;
    if (rate !== "") body.terms = { rate, from_date: from_date || form.start_date, pays, payment, first_due, last_due, final_payment, day_count };
    body.draws = how === "unknown" ? [] : (how === "one" ? draws.slice(0, 1) : draws).filter((d) => d.date && d.principal);
  }
  await saving.run("loan", async () => {
  try {
    const done = await $fetch<{ id: string }>(props.loan ? `/api/org/loans/${props.loan.id}` : "/api/org/loans", { method: props.loan ? "PATCH" : "POST", body });
    await props.reread?.();
    open.value = false;
    emit("saved", done.id);
  } catch (e) {
    error.value = failureReason(e, "That didn't save.");
  }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="loan ? 'Change the Loan' : 'Add a Loan'" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="loan-sheet" @submit.prevent="save">
      <p class="type-meta">Step {{ step + 1 }} of {{ steps.length }} · {{ at === 0 ? "required" : "you can do this later" }}</p>
      <h3 class="type-card">{{ STEPS[at] }}</h3>

      <template v-if="at === 0">
        <label class="block text-sm space-y-1.5">Name<Input v-model="form.title" maxlength="200" placeholder="Roof loan" data-testid="loan-title" /></label>
        <label class="block text-sm space-y-1.5">What it paid for<AppTextarea v-model="form.purpose" rows="2" maxlength="2000" /></label>
        <label class="block text-sm space-y-1.5">Lender
          <select v-model="form.lender" :class="selectClass"><option value="">Not chosen</option><option v-for="v in options.vendors" :key="v.id" :value="v.id">{{ v.name }}</option></select>
        </label>
        <label class="block text-sm space-y-1.5">Last 4 of the loan number<Input v-model="form.loan_mask" maxlength="4" /><span class="type-meta">Never the whole number.</span></label>
        <label class="block text-sm space-y-1.5">Whose loan is it?
          <select v-model="form.fund" :class="selectClass"><option value="">Operating</option><option v-for="f in options.funds" :key="f.id" :value="f.id">{{ f.name }}</option></select>
        </label>
        <label class="block text-sm space-y-1.5">Day the loan was signed<DateInput v-model="form.start_date" data-testid="loan-start" /></label>
      </template>

      <template v-else-if="at === 1">
        <label class="flex gap-2 text-sm"><input v-model="form.how" type="radio" value="limit" /> A limit we draw from. The money arrives in parts.</label>
        <label class="flex gap-2 text-sm"><input v-model="form.how" type="radio" value="one" /> One amount. It all arrived at once.</label>
        <label class="flex gap-2 text-sm"><input v-model="form.how" type="radio" value="unknown" /> We don't know the start. Use what the lender said we owed on one day.</label>
        <template v-if="form.how === 'unknown'">
          <label class="block text-sm space-y-1.5">On this day<DateInput v-model="form.opening_owed_on" /></label>
          <label class="block text-sm space-y-1.5">We owed<Input v-model="form.opening_owed" type="number" step="0.01" min="0" /></label>
          <p class="type-meta">Copy both from a lender statement. Payments before this day are left out of what is owed.</p>
        </template>
        <template v-else>
          <template v-if="form.how === 'limit'">
            <label class="block text-sm space-y-1.5">Limit<Input v-model="form.credit_limit" type="number" step="0.01" min="0" /></label>
            <label class="block text-sm space-y-1.5">Last day to draw<DateInput v-model="form.draw_until" /></label>
          </template>
          <template v-if="!loan">
            <div v-for="(d, i) in form.how === 'one' ? form.draws.slice(0, 1) : form.draws" :key="i" class="grid grid-cols-2 gap-2">
              <label class="block text-sm space-y-1.5">Day the money arrived<DateInput v-model="d.date" /></label>
              <label class="block text-sm space-y-1.5">Amount<Input v-model="d.principal" type="number" step="0.01" min="0" /></label>
            </div>
            <AppButton v-if="form.how === 'limit'" type="button" variant="outline" @click="form.draws.push({ date: '', principal: '' })">Add Another Draw</AppButton>
          </template>
        </template>
      </template>

      <template v-else-if="at === 2">
        <label class="block text-sm space-y-1.5">Yearly rate<Input v-model="form.rate" type="number" step="0.0001" min="0" /></label>
        <label class="block text-sm space-y-1.5">Since<DateInput v-model="form.from_date" /></label>
        <label class="block text-sm space-y-1.5">What is paid
          <select v-model="form.pays" :class="selectClass"><option value="equal">Equal payments. The same amount each time.</option><option value="interest_only">Interest only for now. Nothing borrowed is repaid yet.</option><option value="none">Nothing is due yet</option></select>
        </label>
        <template v-if="form.pays !== 'none'">
          <label v-if="form.pays === 'equal'" class="block text-sm space-y-1.5">Each payment<Input v-model="form.payment" type="number" step="0.01" min="0" /></label>
          <p v-if="paymentNote" class="type-meta">{{ paymentNote }}</p>
          <label class="block text-sm space-y-1.5">First payment<DateInput v-model="form.first_due" /></label>
          <label class="block text-sm space-y-1.5">Last payment<DateInput v-model="form.last_due" /></label>
          <label class="block text-sm space-y-1.5">Large last payment<Input v-model="form.final_payment" type="number" step="0.01" min="0" /></label>
        </template>
        <label class="block text-sm space-y-1.5">How the lender works out interest
          <select v-model="form.day_count" :class="selectClass"><option value="month">A twelfth of the yearly rate each month</option><option value="actual_360">Actual days over 360</option><option value="actual_365">Actual days over 365</option></select>
          <span class="type-meta">If you don't know, keep the first.</span>
        </label>
      </template>

      <template v-else>
        <label class="block text-sm space-y-1.5">Payments leave from
          <select v-model="form.pay_from" :class="selectClass"><option value="">Not chosen</option><option v-for="a in options.accounts" :key="a.id" :value="a.id">{{ a.name }}</option></select>
        </label>
        <label class="block text-sm space-y-1.5">Keep at least this much at the lender<Input v-model="form.deposit_required" type="number" step="0.01" min="0" /></label>
        <fieldset v-if="options.accounts.length" class="text-sm space-y-1">
          <legend>Which accounts count</legend>
          <label v-for="a in options.accounts" :key="a.id" class="flex gap-2"><input v-model="form.deposit_accounts" type="checkbox" :value="a.id" /> {{ a.name }}</label>
        </fieldset>
        <label class="block text-sm space-y-1.5">How the lender measures it<Input v-model="form.deposit_note" maxlength="500" /></label>
        <label class="flex gap-2 text-sm"><input v-model="form.autopay_required" type="checkbox" /> Payments must be by autopay</label>
        <label class="flex gap-2 text-sm"><input v-model="form.assessments_pledged" type="checkbox" /> Assessments are promised to the bank</label>
        <label class="block text-sm space-y-1.5">Rules on paying early<AppTextarea v-model="form.early_note" rows="2" maxlength="2000" /></label>
        <label class="block text-sm space-y-1.5">If a promise is broken<Input v-model="form.rate_if_broken" maxlength="500" /></label>
        <p class="type-meta">Add the documents on the loan's page.</p>
      </template>

      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="loan-sheet-error">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton v-if="step > 0" type="button" variant="outline" @click="step--">Back</AppButton>
        <AppButton v-if="!last" type="button" variant="outline" :disabled="!ready" data-testid="loan-save-later" @click="save">Save and Finish Later</AppButton>
        <AppButton v-if="!last" type="button" :disabled="!ready" data-testid="loan-next" @click="step++">Next</AppButton>
        <AppButton v-else type="submit" :saving="saving.is('loan')" :disabled="!ready" data-testid="loan-save">{{ loan ? "Save" : "Add Loan" }}</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
