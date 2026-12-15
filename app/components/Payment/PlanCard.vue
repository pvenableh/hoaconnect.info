<!--
  PaymentPlanCard — one payment plan (docs/spec-payment-plans.md §8): "2 of 6
  paid · Next $206.06 on Mar 1 · On track", the schedule behind a tap, and what
  can be done with it. The owner's Payments page shows it (Withdraw while
  asked; autopay and Pay off the plan while running). The collections desk
  shows it on a household (`staff`): the schedule open, what has been said, and
  End Plan, which is a board ask. It computes no money.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { noticeWords, planHeadline, shortDay } from "#core/shared/billing/payment-plan-view";
import type { PlanView } from "#core/shared/billing/payment-plan-run";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    plan: PlanView;
    orgId: string | null;
    today: string;
    /** "For Jane Smith · Unit 4B", on a managed owner's plan. */
    heading?: string | null;
    /** The collections desk: notices and End Plan. */
    staff?: boolean;
    /** May take back an asked plan (the owner, or an admin). */
    canWithdraw?: boolean;
    /** An admin or a board seat: may ask to end a running plan. */
    canEnd?: boolean;
    /** The caller's own plan: they choose whether autopay carries it. */
    ownPlan?: boolean;
    /** The caller has autopay on (a signed authorization). */
    autopayOn?: boolean;
    /** Its payments can be paid here now. */
    payable?: boolean;
    demo?: boolean;
  }>(),
  { heading: null, staff: false, canWithdraw: false, canEnd: false, ownPlan: false, autopayOn: false, payable: false, demo: false },
);
const emit = defineEmits<{ changed: []; "pay-off": [planId: string] }>();

const { confirm } = useConfirm();
const open = ref(props.staff);
const saving = useSaving();
const error = ref<string | null>(null);
const ending = ref(false);
const reason = ref("");
const autopaySheet = ref(false);
/** The switch as the server last took it, until the page reads again. */
const carried = ref(props.plan.autopay);
watch(
  () => props.plan.autopay,
  (v) => (carried.value = v),
);

const head = computed(() => planHeadline(props.plan, props.today));
const running = computed(() => props.plan.status === "active");
const notices = computed(() => props.plan.notices ?? []);

/** One write of the card; `then` runs once it worked. */
async function send(what: "withdraw" | "end" | "autopay", body: Record<string, unknown>, done: string, then?: () => void, choice?: boolean) {
  if (!props.orgId) return;
  await saving.run(
    what,
    async () => {
      error.value = null;
      try {
        await $fetch(`/api/org/money/payment-plans/${props.plan.id}/${what}`, { method: "POST", body: { orgId: props.orgId, ...body } });
        toast.success(done);
        then?.();
        emit("changed");
      } catch (e: any) {
        error.value = failureReason(e, "That didn't go through. Try again.");
      }
    },
    { choice },
  );
}

async function withdraw() {
  const ok = await confirm({ title: "Withdraw this ask?", body: "The board stops deciding it. What is past due stays owed.", confirmLabel: "Withdraw" });
  if (ok) await send("withdraw", {}, "Withdrawn");
}

/** Kept until an ask goes through, so a retry after a timeout is the same ask. */
let endKey = crypto.randomUUID();
async function askToEnd() {
  if (!reason.value.trim()) return;
  await send("end", { reason: reason.value.trim(), clientKey: endKey }, "Sent to the board for approval", () => {
    ending.value = false;
    reason.value = "";
    endKey = crypto.randomUUID();
  });
}

const carry = (on: boolean) =>
  send("autopay", { autopay: on }, on ? "Autopay will pay each one" : "You'll pay each one yourself", () => (carried.value = on), on);
function setAutopay(on: boolean) {
  // Without autopay already on, the authorization is signed first (§6).
  if (on && !props.autopayOn) autopaySheet.value = true;
  else void carry(on);
}
const autopaySaved = () => {
  autopaySheet.value = false;
  void carry(true);
};
</script>

<template>
  <section :ref="saving.root" class="ios-card p-5 space-y-3" data-testid="plan-card" :data-plan="plan.id">
    <!-- allow-raw-button: the whole summary opens the schedule -->
    <button type="button" class="ios-press flex min-h-11 w-full items-start gap-3 text-left" :aria-expanded="open" data-testid="plan-card-toggle" @click="open = !open">
      <span class="min-w-0 flex-1">
        <span v-if="heading" class="type-micro t-text-muted block">{{ heading }}</span>
        <span class="type-card block">Payment plan</span>
        <span class="type-meta block tabular-nums" data-testid="plan-card-detail">{{ head.detail }}</span>
        <span class="mt-1 flex flex-wrap items-center gap-x-2">
          <AppStatusDot :tone="head.status.tone" :label="head.status.label" />
          <span v-if="head.ahead" class="type-meta" data-testid="plan-ahead">{{ head.ahead }}</span>
        </span>
      </span>
      <Icon :name="open ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="mt-0.5 size-4 shrink-0 t-text-muted" />
    </button>

    <p v-if="plan.status === 'asked'" class="type-meta t-text-muted" data-testid="plan-card-asked">
      <template v-if="plan.askedAt">Asked on {{ shortDay(plan.askedAt) }}. </template>The board will answer.
    </p>
    <p v-if="staff && plan.note" class="type-meta t-text-muted" data-testid="plan-card-note">“{{ plan.note }}”</p>

    <PaymentPlanSchedule v-if="open" :installments="plan.installments" :states="plan.state?.installments" />

    <template v-if="running">
      <p v-if="!staff" class="type-meta t-text-muted">Your regular dues are billed as usual.</p>
      <div v-if="ownPlan && !staff" class="flex min-h-11 items-center justify-between gap-3">
        <span :id="`plan-carry-${plan.id}`" class="type-body t-text">Pay each one automatically</span>
        <AppSwitch :model-value="saving.choice('autopay', carried)" :disabled="saving.is('autopay') || demo" :aria-labelledby="`plan-carry-${plan.id}`" data-testid="plan-card-autopay" @update:model-value="setAutopay" />
      </div>
      <p v-else-if="staff && plan.autopay" class="type-meta t-text-muted">Autopay pays each one.</p>
      <AppButton v-if="payable && !staff" variant="outline" class="h-11 w-full sm:w-auto" data-testid="plan-pay-off" @click="emit('pay-off', plan.id)">
        Pay off the plan
      </AppButton>
    </template>

    <div v-if="staff && notices.length" class="space-y-1" data-testid="plan-notices">
      <p class="type-micro t-text-muted">What was said</p>
      <p v-for="(r, i) in notices" :key="i" class="type-meta t-text-muted">{{ noticeWords(r) }}</p>
    </div>

    <AppButton v-if="plan.status === 'asked' && canWithdraw" variant="outline" class="h-11 w-full sm:w-auto" :saving="saving.is('withdraw')" saving-label="Withdrawing…" :disabled="demo" data-testid="plan-card-withdraw" @click="withdraw">
      Withdraw
    </AppButton>

    <template v-if="running && canEnd">
      <AppButton v-if="!ending" variant="outline" class="h-11 w-full sm:w-auto" :disabled="demo" data-testid="plan-end" @click="ending = true">End Plan</AppButton>
      <div v-else class="space-y-2" data-testid="plan-end-form">
        <label :for="`plan-end-${plan.id}`" class="type-card block">Why end it</label>
        <AppTextarea :id="`plan-end-${plan.id}`" v-model="reason" rows="3" maxlength="1000" data-testid="plan-end-reason" />
        <p class="type-meta t-text-muted">The board approves it. If it does, what is left is due that day.</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="ghost" @click="ending = false">Cancel</AppButton>
          <AppButton type="button" :saving="saving.is('end')" saving-label="Sending…" :disabled="!reason.trim()" data-testid="plan-end-send" @click="askToEnd">Ask to End</AppButton>
        </div>
      </div>
    </template>

    <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="plan-card-error">{{ error }}</p>

    <PaymentAutopaySheet v-if="ownPlan && !staff" :open="autopaySheet" :org-id="orgId" @close="autopaySheet = false" @saved="autopaySaved" />
  </section>
</template>
