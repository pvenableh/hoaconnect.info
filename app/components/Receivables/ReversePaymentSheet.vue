<!--
  ReversePaymentSheet — take back an offline payment, in full or in part: a
  returned check, money handed back, a payment entered in error
  (docs/spec-receivables.md §4, Decided 4: admins only). POST
  payments/[id]/reverse; with no lines the server comes off credit first, then
  the newest due, and the charges it paid reopen by what they took. The reverse
  key is made when the sheet opens, so a double click reverses once. A bottom
  sheet wrapping AppBottomSheet.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, dollarsToCents, errorOf, paidWith, type PaymentRow } from "./receivables";

const props = defineProps<{ orgId: string; payment: PaymentRow | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: [] }>();

const REASONS = [
  { value: "returned", label: "Returned by the bank" },
  { value: "refund", label: "Money handed back" },
  { value: "entered_in_error", label: "Entered in error" },
];

/** What the payment still holds: its payment and credit rows less what was already reversed. */
const heldCents = computed(() => {
  const p = props.payment;
  if (!p) return 0;
  if (!p.allocations.length) return Math.round(p.amount * 100);
  const sum = p.allocations.filter((a) => a.kind === "payment" || a.kind === "credit" || a.kind === "refund").reduce((t, a) => t + Math.round(a.amount * 100), 0);
  return Math.max(0, sum);
});

const amount = ref("");
const reason = ref("returned");
const saving = ref(false);
const error = ref("");
const clientKey = ref("");

watch(
  () => [open.value, props.payment?.id] as const,
  ([isOpen]) => {
    if (!isOpen) return;
    clientKey.value = crypto.randomUUID();
    error.value = "";
    reason.value = "returned";
    amount.value = (heldCents.value / 100).toFixed(2);
  },
  { immediate: true },
);

const cents = computed(() => dollarsToCents(amount.value));
const problem = computed(() => {
  if (!cents.value) return "Enter an amount more than zero.";
  if (cents.value > heldCents.value) return `Only ${centsMoney(heldCents.value)} of this payment is left to reverse.`;
  return "";
});

async function save() {
  if (problem.value || saving.value || !props.payment) return;
  saving.value = true;
  error.value = "";
  try {
    await $fetch(`/api/org/payments/${encodeURIComponent(props.payment.id)}/reverse`, {
      method: "POST",
      body: { orgId: props.orgId, amount: (cents.value ?? 0) / 100, reason: reason.value, clientKey: clientKey.value },
    });
    toast.success("Payment reversed");
    open.value = false;
    emit("done");
  } catch (e) {
    error.value = errorOf(e);
    if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Reverse a payment" size="md">
    <form v-if="payment" class="space-y-4" novalidate data-testid="reverse-sheet" @submit.prevent="save">
      <p class="text-sm t-text">
        {{ paidWith(payment) }} from {{ payment.unidentified ? "someone not named yet" : payment.memberName || "a household" }}, {{ centsMoney(Math.round(payment.amount * 100)) }}.
        <template v-if="payment.unidentified">It leaves Needs a name, and the community's ledger records the reversal.</template>
        <template v-else>Charges it paid reopen by what it paid on them, and the community's ledger records the reversal.</template>
      </p>
      <div class="space-y-1.5">
        <Label for="rv-reason">Why</Label>
        <select id="rv-reason" v-model="reason" class="w-full px-3 py-2 border rounded-md bg-background">
          <option v-for="r in REASONS" :key="r.value" :value="r.value">{{ r.label }}</option>
        </select>
      </div>
      <div v-if="!payment.unidentified" class="space-y-1.5">
        <Label for="rv-amount">Amount to reverse</Label>
        <div class="flex items-center gap-1.5">
          <span class="t-text-muted">$</span>
          <AppInput id="rv-amount" v-model="amount" inputmode="decimal" class="flex-1" />
        </div>
        <p class="text-xs t-text-muted">Up to {{ centsMoney(heldCents) }}. Credit comes back first, then the newest charges.</p>
      </div>
      <p v-if="problem" class="text-sm text-destructive">{{ problem }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" variant="destructive" class="rounded-md" :disabled="!!problem || saving" data-testid="reverse-save">
          <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Reverse Payment
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
