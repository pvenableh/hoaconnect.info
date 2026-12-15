<!--
  FinanceApprovalPlan — what a payment plan approval shows before anyone
  decides (docs/spec-payment-plans.md §8.2): the charges it covers, the
  schedule, whether autopay pays it and the home's earlier plans. An ask still
  waiting can have its number of payments and first date changed (never the
  total): that opens the next round, and whoever changed it can't decide it.
  The owner's note is the approval's reason, shown by the page.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars } from "#core/shared/money/who-paid";
import { planMoney, scheduleSentence, shortDay } from "#core/shared/billing/payment-plan-view";
import { addDays, FIRST_DUE_MAX_DAYS, FIRST_DUE_MIN_DAYS, type PlanInstallment } from "#core/shared/billing/payment-plan";
import { localDay } from "#core/shared/billing/bills";
import { failureReason } from "#core/shared/failure-reason";

export interface ApprovalPlanSubject {
  type: "plan";
  action: "ask" | "end";
  id: string;
  unit: string;
  household: string | null;
  amount: number | null;
  status: string;
  installments: PlanInstallment[];
  autopay: boolean;
  maxCount: number;
  covered: Array<{ id: string; title: string | null; amount: number }>;
  past: Array<{ id: string; status: string; totalCents: number; askedAt: string | null; endedAt: string | null; endReason: string | null }>;
}

const props = defineProps<{
  subject: ApprovalPlanSubject;
  orgId: string | null;
  /** The approval still waits and the viewer is an admin or on the board. */
  canChange?: boolean;
}>();
const emit = defineEmits<{ changed: [] }>();

const changing = ref(false);
const count = ref(2);
const firstDue = ref("");
const saving = useSaving();
const error = ref<string | null>(null);

const today = localDay();
const from = addDays(today, FIRST_DUE_MIN_DAYS);
const to = addDays(today, FIRST_DUE_MAX_DAYS);

function startChange() {
  count.value = props.subject.installments.length;
  firstDue.value = props.subject.installments[0]?.due ?? from;
  error.value = null;
  changing.value = true;
}

async function change() {
  if (!props.orgId) return;
  await saving.run(async () => {
    error.value = null;
    try {
      await $fetch(`/api/org/money/payment-plans/${props.subject.id}/schedule`, {
        method: "POST",
        body: { orgId: props.orgId, count: count.value, firstDue: firstDue.value },
      });
      toast.success("Changed. A new round of approval started.");
      changing.value = false;
      emit("changed");
    } catch (e: any) {
      error.value = failureReason(e, "That didn't go through. Try again.");
    }
  });
}

const PAST: Record<string, string> = { asked: "Asked", active: "Running", paid_off: "Paid off", ended: "Ended", rejected: "Not approved", withdrawn: "Withdrawn" };
const pastWords = (p: ApprovalPlanSubject["past"][number]) =>
  [p.askedAt ? `Asked ${shortDay(p.askedAt)}` : "", `${PAST[p.status] ?? p.status}${p.endReason === "sold" ? " (home sold)" : ""}`, planMoney(p.totalCents)]
    .filter(Boolean)
    .join(" · ");
</script>

<template>
  <div class="space-y-3 border-t t-border pt-3" data-testid="approval-plan">
    <template v-if="subject.covered.length && subject.action === 'ask'">
      <p class="type-micro t-text-muted">What it covers</p>
      <AppGroupedList as="ul" aria-label="What the plan covers">
        <li v-for="c in subject.covered" :key="c.id" data-testid="approval-plan-covered">
          <AppGroupedRow :title="c.title ?? 'A charge'" :trailing="dollars(c.amount)" />
        </li>
      </AppGroupedList>
    </template>

    <p class="type-body t-text" data-testid="approval-plan-schedule">{{ scheduleSentence(subject.installments) }}</p>
    <PaymentPlanSchedule :installments="subject.installments" />
    <p v-if="subject.autopay" class="type-meta t-text-muted">Autopay pays each one.</p>

    <template v-if="canChange && subject.action === 'ask' && subject.status === 'asked'">
      <AppButton v-if="!changing" variant="outline" class="h-11" data-testid="approval-plan-change" @click="startChange">Change Payments</AppButton>
      <form v-else :ref="saving.root" class="space-y-3" data-testid="approval-plan-form" @submit.prevent="change">
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1.5">
            <label :for="`plan-count-${subject.id}`" class="type-card block">Number of payments</label>
            <AppInput :id="`plan-count-${subject.id}`" v-model.number="count" type="number" inputmode="numeric" min="2" :max="subject.maxCount" data-testid="approval-plan-count" />
          </div>
          <div class="space-y-1.5">
            <label :for="`plan-first-${subject.id}`" class="type-card block">First payment</label>
            <DateInput :id="`plan-first-${subject.id}`" v-model="firstDue" :min="from" :max="to" />
          </div>
        </div>
        <p class="type-meta t-text-muted">The total stays the same. The approvals start again, and you can't decide the new round.</p>
        <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="approval-plan-error">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="ghost" @click="changing = false">Cancel</AppButton>
          <AppButton type="submit" :saving="saving.is()" :disabled="!firstDue || !count" data-testid="approval-plan-save">Change</AppButton>
        </div>
      </form>
    </template>

    <div v-if="subject.past.length" class="space-y-1" data-testid="approval-plan-past">
      <p class="type-micro t-text-muted">Earlier plans for this home</p>
      <p v-for="p in subject.past" :key="p.id" class="type-meta t-text-muted">{{ pastWords(p) }}</p>
    </div>
  </div>
</template>
