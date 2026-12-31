<!--
  AssessmentWizard — publish a special assessment (docs/spec-funds.md §5, Q8:
  admins only). Four steps: purpose and total; split method with the per-unit
  preview; one date or installments; fund and review. Every number shown comes
  from POST /api/org/funds/assessments/preview, and publishing sends the same
  body to POST /api/org/funds/assessments, so what is reviewed is what is
  billed. A new fund is opened by default (named after the purpose); an
  existing one comes from FundSelect. Not wired into a page here.
-->
<script setup lang="ts">
import { noticeRefusal } from "#core/shared/funds/florida";
import { Button } from "~/components/ui/button";
import DateInput from "~/components/DateInput.vue";
import FundSelect from "~/components/Funds/FundSelect.vue";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; projectId?: string | null }>();
const emit = defineEmits<{ published: [result: { fund: { id: string; name: string }; created: number; replayed: boolean }] }>();

type Method = "equal" | "unit_rate" | "percent_interest";
interface PlanCharge { unitId: string; unitNumber: string; memberId: string; memberName: string; dueDate: string; amountCents: number; installment: number; installments: number }
interface Plan {
  totalCents: number;
  requestedCents: number;
  charges: PlanCharge[];
  perUnit: Array<{ unitId: string; unitNumber: string; cents: number }>;
  unbilledUnits: Array<{ unitId: string; unitNumber: string }>;
  noRateUnits: Array<{ unitId: string; unitNumber: string }>;
  installments: Array<{ dueDate: string; share: number }>;
}

const steps = ["Amount", "Split", "Dates", "Review"] as const;
const step = ref(0);
const purpose = ref("");
const notice = ref({ sentOn: "", how: "", meetingOn: "" });
const total = ref<number | null>(null);
const method = ref<Method>("equal");
const dates = ref<Array<{ dueDate: string; share: number }>>([{ dueDate: "", share: 1 }]);
const existingFund = ref("");
const fundName = ref("");
const plan = ref<Plan | null>(null);
const previewing = ref(false);
const saving = useSaving();
// Florida's written notice (core/shared/funds/florida.ts); no fields under another law.
const { rules } = useFundRules(() => props.orgId);
const noticeBody = computed(() => ({ sent_on: notice.value.sentOn, how: notice.value.how.trim(), meeting_on: notice.value.meetingOn || null }));
const noticeProblem = computed(() => noticeRefusal(rules.value.law, noticeBody.value, new Date().toISOString().slice(0, 10)));
const error = ref("");
// docs/plan-loan-tracking.md §7: a reminder, never a block. Failing to read it says nothing.
const pledged = ref<Array<{ fund: string; lender: string }>>([]);
onMounted(async () => {
  pledged.value = await $fetch<{ pledged: Array<{ fund: string; lender: string }> }>("/api/org/loans/notes", { query: { orgId: props.orgId } }).then((r) => r.pledged ?? []).catch(() => []);
});
const pledgedTo = computed(() => pledged.value.find((p) => p.fund === existingFund.value)?.lender ?? null);
// One key per wizard session: a double click or a retry never bills twice.
const key = ref(crypto.randomUUID());

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const planBody = () => ({
  orgId: props.orgId,
  purpose: purpose.value.trim(),
  totalAmount: Number(total.value),
  split_method: method.value,
  // By percentage interest, a home's co-owners split it by their ownership share.
  co_owner_split: method.value === "percent_interest" ? "ownership" : "primary",
  installments: dates.value.map((d) => ({ dueDate: d.dueDate || new Date().toISOString().slice(0, 10), share: Number(d.share) || 1 })),
});
const errorOf = (e: any) => failureReason(e, "Something went wrong.");

async function preview() {
  previewing.value = true;
  error.value = "";
  try {
    plan.value = (await $fetch<{ plan: Plan }>("/api/org/funds/assessments/preview", { method: "POST", body: planBody() })).plan;
    return true;
  } catch (e) {
    error.value = errorOf(e);
    return false;
  } finally {
    previewing.value = false;
  }
}

const canNext = computed(() => {
  if (step.value === 0) return purpose.value.trim().length > 0 && Number(total.value) > 0;
  if (step.value === 2) return dates.value.every((d) => !!d.dueDate && Number(d.share) > 0);
  return true;
});

async function next() {
  if (step.value === 0 || step.value === 1 || step.value === 2) {
    if (!(await preview())) return;
  }
  if (step.value === 2 && !fundName.value) fundName.value = purpose.value.trim().slice(0, 80);
  step.value++;
}

async function publish() {
  await saving.run(async () => {
    error.value = "";
    try {
      const fund = existingFund.value ? { id: existingFund.value } : { name: fundName.value.trim(), ...(props.projectId ? { project: props.projectId } : {}) };
      const result = await $fetch<{ fund: { id: string; name: string }; created: number; replayed: boolean }>("/api/org/funds/assessments", {
        method: "POST",
        body: { ...planBody(), key: key.value, fund, ...(rules.value.law ? { notice: noticeBody.value } : {}) },
      });
      emit("published", result);
    } catch (e) {
      error.value = errorOf(e);
    }
  });
}

const addDate = () => dates.value.push({ dueDate: "", share: 1 });
</script>

<template>
  <div :ref="saving.root" class="space-y-4">
    <ol class="flex gap-2 text-sm text-muted-foreground">
      <li v-for="(s, i) in steps" :key="s" :class="i === step ? 'font-semibold text-foreground' : ''">{{ i + 1 }}. {{ s }}</li>
    </ol>

    <div v-if="step === 0" class="space-y-3">
      <label class="block text-sm">What is it for?
        <input v-model="purpose" maxlength="200" class="mt-1 w-full px-3 py-2 border rounded-md bg-background" placeholder="Roof replacement" />
      </label>
      <label class="block text-sm">Total to raise (USD)
        <input v-model.number="total" type="number" min="0" step="0.01" class="mt-1 w-full px-3 py-2 border rounded-md bg-background" />
      </label>
    </div>

    <div v-else-if="step === 1" class="space-y-3">
      <label class="block text-sm">How is it split?
        <select v-model="method" class="mt-1 w-full px-3 py-2 border rounded-md bg-background" @change="preview">
          <option value="equal">Equally per unit</option>
          <option value="unit_rate">By each unit's dues rate</option>
          <option value="percent_interest">By percentage interest</option>
        </select>
      </label>
      <ul v-if="plan" class="text-sm divide-y border rounded-md max-h-64 overflow-auto">
        <li v-for="u in plan.perUnit" :key="u.unitId" class="flex justify-between px-3 py-1.5"><span>Unit {{ u.unitNumber }}</span><span>{{ money(u.cents) }}</span></li>
      </ul>
      <p v-if="plan?.noRateUnits.length" class="text-sm text-warning">
        {{ plan.noRateUnits.length }} unit(s) have no dues rate and are left out: {{ plan.noRateUnits.map((u) => u.unitNumber).join(", ") }}.
      </p>
      <p v-if="plan?.unbilledUnits.length" class="text-sm text-warning">
        {{ plan.unbilledUnits.length }} unit(s) have no owner and are left out: {{ plan.unbilledUnits.map((u) => u.unitNumber).join(", ") }}.
      </p>
    </div>

    <div v-else-if="step === 2" class="space-y-3">
      <p class="text-sm text-muted-foreground">One due date, or add more to split each share into installments (weights are relative).</p>
      <div v-for="(d, i) in dates" :key="i" class="flex gap-2 items-center">
        <DateInput v-model="d.dueDate" :aria-label="`Due date ${i + 1}`" />
        <input v-if="dates.length > 1" v-model.number="d.share" type="number" min="0" step="any" class="w-24 px-3 py-2 border rounded-md bg-background" :aria-label="`Share ${i + 1}`" />
        <Button v-if="dates.length > 1" type="button" variant="outline" size="sm" @click="dates.splice(i, 1)">Remove</Button>
      </div>
      <Button type="button" variant="outline" size="sm" @click="addDate">Add installment</Button>
    </div>

    <div v-else class="space-y-3">
      <label class="block text-sm">Fund
        <FundSelect v-model="existingFund" :org-id="orgId" />
      </label>
      <p class="text-xs text-muted-foreground">Leave on Operating to open a new fund; or pick an existing special assessment fund.</p>
      <p v-if="pledgedTo" class="text-sm" role="note" data-testid="assessment-pledged">Assessments are promised to {{ pledgedTo }}. Check the loan agreement before you change them.</p>
      <label v-if="!existingFund" class="block text-sm">New fund name
        <input v-model="fundName" maxlength="80" class="mt-1 w-full px-3 py-2 border rounded-md bg-background" />
      </label>
      <div v-if="rules.law" class="space-y-3" data-testid="assessment-notice">
        <label class="block text-sm">Notice sent on
          <DateInput v-model="notice.sentOn" />
        </label>
        <label class="block text-sm">How it was sent
          <input v-model="notice.how" maxlength="200" class="mt-1 w-full px-3 py-2 border rounded-md bg-background" placeholder="Mailed and emailed to every owner" />
        </label>
        <label v-if="rules.law === 'fl_720'" class="block text-sm">Date of the meeting that levies it
          <DateInput v-model="notice.meetingOn" />
        </label>
        <p v-if="noticeProblem" class="text-sm text-warning">{{ noticeProblem }}</p>
      </div>
      <div v-if="plan" class="text-sm border rounded-md p-3 space-y-1">
        <p><strong>{{ money(plan.totalCents) }}</strong> for {{ purpose }}, across {{ plan.perUnit.length }} unit(s), {{ plan.charges.length }} charge(s).</p>
        <p v-if="plan.totalCents !== plan.requestedCents" class="text-warning">The charges total {{ money(plan.totalCents) }}, not {{ money(plan.requestedCents) }}.</p>
        <p v-for="d in plan.installments" :key="d.dueDate">Due {{ d.dueDate }}</p>
      </div>
    </div>

    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>

    <div class="flex justify-between">
      <Button type="button" variant="outline" :disabled="step === 0 || previewing" @click="step--">Back</Button>
      <Button v-if="step < 3" type="button" :disabled="!canNext || previewing" @click="next">Next</Button>
      <AppButton v-else type="button" :saving="saving.is()" saving-label="Publishing…" :disabled="previewing || (!existingFund && !fundName.trim()) || !!noticeProblem" @click="publish">Publish assessment</AppButton>
    </div>
  </div>
</template>
