<script setup lang="ts">
/** Record a payment or draw, add a lender statement or document, or change the terms (§6.3). */
import { EXPENSE_CATEGORIES } from "#core/shared/finance/categories";
import { failureReason } from "#core/shared/failure-reason";
import type { LoanView } from "#core/server/utils/loans";
import { cents, FILE_WORDS, selectClass } from "./words";

export type RecordWhat = "payment" | "draw" | "added" | "statement" | "terms" | "earlier" | "file" | "schedule";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ orgId: string; loan: LoanView; what: RecordWhat; today: string; booksStart?: string | null; accounts?: Array<{ id: string; name: string }>;
  /** Rereads the loan. The sheet says "Saving…" until it is done, so it never closes on an old list. */
  reread: () => Promise<unknown>;
}>();

const TITLES: Record<RecordWhat, string> = { payment: "Record a Payment", draw: "Record a Draw", added: "Added by the Lender", earlier: "Add an Earlier Rate", statement: "Add a Lender Statement", terms: "Change the Terms", file: "Add a Document", schedule: "Upload the Lender's List of Payments" };
const saving = useSaving();
const error = ref("");
const ask = ref("");
const clientKey = ref("");
const file = ref<File | null>(null);
const isTerms = computed(() => props.what === "terms" || props.what === "earlier");
const form = reactive({ date: "", amount: "", interest: "", fee: "", early: false, lender_owed: "", lender_interest_ytd: "", note: "", rate: "", pays: "equal", payment: "", first_due: "", last_due: "", final_payment: "", reason: "rate_change", kind: "agreement", title: "", bank_account: "", contractor: false, who: "", category: "" });
/** From the books start, money that moved names its bank account (§4.5). */
const toContractor = computed(() => props.what === "draw" && form.contractor);
const needsAccount = computed(() => !toContractor.value && (props.what === "payment" || props.what === "draw") && !!props.booksStart && form.date >= props.booksStart);

watch(open, (now) => {
  if (!now) return;
  const next = props.what === "payment" ? props.loan.next : null;
  const dollars = (c: number | null | undefined) => (c == null ? "" : String(c / 100));
  Object.assign(form, { date: props.what === "earlier" ? props.loan.startDate : props.today, amount: dollars(next?.total), interest: dollars(next?.interest), fee: "", early: false, lender_owed: "", lender_interest_ytd: "", note: "", rate: "", pays: "equal", payment: "", first_due: "", last_due: "", final_payment: "", reason: props.what === "earlier" || !props.loan.terms.length ? "start" : "rate_change", kind: "agreement", title: "", bank_account: props.loan.payFrom ?? "", contractor: false, who: "", category: "" });
  file.value = null;
  error.value = "";
  ask.value = "";
  clientKey.value = crypto.randomUUID();
}, { immediate: true });

// Paid early is all principal.
watch(() => form.early, (early) => {
  if (early) Object.assign(form, { amount: "", interest: "" });
});

const principal = computed(() => Math.round(Number(form.amount || 0) * 100) - Math.round(Number(form.interest || 0) * 100) - Math.round(Number(form.fee || 0) * 100));
const ready = computed(() => {
  if (props.what === "file" || props.what === "schedule") return !!file.value;
  if (!form.date) return false;
  if (isTerms.value) return form.rate !== "";
  if (props.what === "added") return Number(form.interest) + Number(form.fee) > 0;
  if (props.what === "statement") return form.lender_owed !== "";
  if (needsAccount.value && !form.bank_account) return false;
  if (toContractor.value && (!form.who.trim() || !form.category)) return false;
  return Number(form.amount) > 0 && (props.what !== "payment" || (principal.value >= 0 && (form.early || String(form.interest) !== "")));
});

function body() {
  const base = { orgId: props.orgId, clientKey: clientKey.value };
  const { date, note } = form;
  if (isTerms.value) {
    const { rate, pays, payment, first_due, last_due, final_payment, reason } = form;
    return { ...base, from_date: date, rate, pays, payment, first_due, last_due, final_payment, reason };
  }
  if (props.what === "statement") return { ...base, kind: "statement", date, note, lender_owed: form.lender_owed, lender_interest_ytd: form.lender_interest_ytd };
  if (props.what === "added") return { ...base, kind: "added", date, note, interest: form.interest, fee: form.fee };
  const bank_account = needsAccount.value ? form.bank_account : undefined;
  if (props.what === "draw") return { ...base, kind: "draw", date, note, principal: form.amount, bank_account, ...(form.contractor ? { contractor: { who: form.who, category: form.category } } : {}) };
  return { ...base, bank_account, kind: form.early ? "early_paydown" : "payment", date, note, principal: principal.value / 100, interest: form.interest, fee: form.fee };
}

async function save(confirmed = false) {
  if (!ready.value) return;
  error.value = "";
  const url = `/api/org/loans/${props.loan.id}/${isTerms.value ? "terms" : props.what === "file" ? "files" : props.what === "schedule" ? "schedule" : "entries"}`;
  await saving.run("record", async () => {
  try {
    if (props.what === "schedule") {
      await $fetch(url, { method: "POST", body: { orgId: props.orgId, csv: await file.value!.text() } });
    } else if (props.what === "file") {
      const data = new FormData();
      for (const [k, v] of Object.entries({ orgId: props.orgId, kind: form.kind, title: form.title, dated: form.date })) data.append(k, v);
      data.append("file", file.value!);
      await $fetch(url, { method: "POST", body: data });
    } else {
      await $fetch(url, { method: "POST", body: { ...body(), confirmed } });
    }
    await props.reread();
    open.value = false;
  } catch (e) {
    const data = (e as { data?: { data?: { code?: string } } }).data?.data;
    if (data?.code === "maybe_bank_row") ask.value = failureReason(e, "Is it this one?");
    else error.value = failureReason(e, "That didn't save.");
  }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="TITLES[what]" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="loan-record-sheet" @submit.prevent="save()">
      <template v-if="what === 'file'">
        <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" data-testid="loan-file" @change="file = ($event.target as HTMLInputElement).files?.[0] ?? null" />
        <label class="block text-sm space-y-1.5">What it is
          <select v-model="form.kind" :class="selectClass"><option v-for="(words, value) in FILE_WORDS" :key="value" :value="value">{{ words }}</option></select>
        </label>
        <label class="block text-sm space-y-1.5">Name (optional)<Input v-model="form.title" maxlength="200" /></label>
        <label class="block text-sm space-y-1.5">Date on it<DateInput v-model="form.date" /></label>
      </template>

      <template v-else-if="what === 'schedule'">
        <p class="type-meta">A CSV file with the headings Date, Interest and Principal. Payment and Balance columns are checked too. A new list replaces the old one; payments you have already labelled stay as they are.</p>
        <input type="file" accept=".csv,text/csv" data-testid="loan-schedule-file" @change="file = ($event.target as HTMLInputElement).files?.[0] ?? null" />
      </template>

      <template v-else>
        <label class="block text-sm space-y-1.5">{{ isTerms ? "These terms begin" : "Date" }}<DateInput v-model="form.date" data-testid="loan-date" /></label>

        <template v-if="what === 'payment'">
          <label class="flex gap-2 text-sm"><input v-model="form.early" type="checkbox" data-testid="loan-early" /> This was paid early</label>
          <p v-if="form.early && loan.earlyNote" class="text-sm" role="note" data-testid="loan-early-note">{{ loan.earlyNote }}</p>
        </template>

        <template v-if="what === 'draw'">
          <label class="flex gap-2 text-sm"><input v-model="form.contractor" type="checkbox" data-testid="loan-contractor" /> Paid Straight to a Contractor</label>
          <template v-if="form.contractor">
            <label class="block text-sm space-y-1.5">Who was paid<Input v-model="form.who" maxlength="200" data-testid="loan-contractor-who" /></label>
            <label class="block text-sm space-y-1.5">Category
              <select v-model="form.category" :class="selectClass" data-testid="loan-contractor-category">
                <option value="" disabled>Choose a category</option>
                <option v-for="c in EXPENSE_CATEGORIES.filter((x) => x.key !== 'loan_interest')" :key="c.key" :value="c.key">{{ c.label }}</option>
              </select>
            </label>
            <p v-if="booksStart && form.date < booksStart" class="type-meta">This money was never in your bank account, so it is not in the spending from your statements.</p>
          </template>
        </template>

        <label v-if="what === 'payment' || what === 'draw'" class="block text-sm space-y-1.5">Amount<Input v-model="form.amount" type="number" step="0.01" min="0" data-testid="loan-amount" /></label>
        <template v-if="what === 'payment' && !form.early">
          <label class="block text-sm space-y-1.5">Interest, from the lender<Input v-model="form.interest" type="number" step="0.01" min="0" /></label>
          <label class="block text-sm space-y-1.5">Fee<Input v-model="form.fee" type="number" step="0.01" min="0" /></label>
          <p v-if="form.amount" class="type-meta">Principal (what you borrowed) is the rest: {{ cents(principal) }}<template v-if="String(form.interest) === ''">. Give the interest first, or 0 if there was none.</template></p>
        </template>

        <label v-if="needsAccount" class="block text-sm space-y-1.5">{{ what === "draw" ? "Into which bank account" : "Paid from which bank account" }}
          <select v-model="form.bank_account" :class="selectClass" data-testid="loan-bank-account">
            <option value="" disabled>Choose the account</option>
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>

        <template v-if="what === 'added'">
          <p class="type-meta">A charge the lender put on what is owed, with no money leaving your bank.</p>
          <label class="block text-sm space-y-1.5">Interest added<Input v-model="form.interest" type="number" step="0.01" min="0" data-testid="loan-added-interest" /></label>
          <label class="block text-sm space-y-1.5">Fee added<Input v-model="form.fee" type="number" step="0.01" min="0" /></label>
        </template>

        <template v-if="what === 'statement'">
          <label class="block text-sm space-y-1.5">What the lender says is owed<Input v-model="form.lender_owed" type="number" step="0.01" min="0" /></label>
          <label class="block text-sm space-y-1.5">Interest paid this year, if printed<Input v-model="form.lender_interest_ytd" type="number" step="0.01" min="0" /></label>
        </template>

        <template v-if="isTerms">
          <label class="block text-sm space-y-1.5">Yearly rate<Input v-model="form.rate" type="number" step="0.0001" min="0" /></label>
          <label class="block text-sm space-y-1.5">What is paid
            <select v-model="form.pays" :class="selectClass"><option value="equal">Equal payments</option><option value="interest_only">Interest only</option><option value="none">Nothing is due yet</option></select>
          </label>
          <label v-if="form.pays === 'equal'" class="block text-sm space-y-1.5">Each payment<Input v-model="form.payment" type="number" step="0.01" min="0" /></label>
          <label class="block text-sm space-y-1.5">First payment<DateInput v-model="form.first_due" /></label>
          <label class="block text-sm space-y-1.5">Last payment<DateInput v-model="form.last_due" /></label>
          <label class="block text-sm space-y-1.5">Large last payment<Input v-model="form.final_payment" type="number" step="0.01" min="0" /></label>
          <label class="block text-sm space-y-1.5">Why
            <select v-model="form.reason" :class="selectClass"><option value="start">The first terms</option><option value="rate_change">The rate changed</option><option value="new_stage">A new stage began</option><option value="early_paydown">Paid some early</option><option value="other">Something else</option></select>
          </label>
        </template>
        <label v-else class="block text-sm space-y-1.5">Note (optional)<Input v-model="form.note" maxlength="500" /></label>
      </template>

      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="loan-record-error">{{ error }}</p>
      <div v-if="ask" class="text-sm space-y-2" role="alert">
        <p>{{ ask }} If it is, leave this and label that bank row instead.</p>
        <AppButton type="button" variant="outline" data-testid="loan-not-that-one" @click="save(true)">No, Record It</AppButton>
      </div>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is('record')" :disabled="!ready" data-testid="loan-record-save">Save</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
