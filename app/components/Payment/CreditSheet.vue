<!--
  PaymentCreditSheet — Issue a Credit (docs/spec-payments-desk.md §6.3, D-28):
  goodwill, a correction or an overpayment found later. Ask the Board posts to
  4.4a's /api/org/money/credits; nothing is booked until it is approved.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";

const props = defineProps<{ open: boolean; orgId: string | null; memberId: string | null; name?: string | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; asked: [] }>();

const form = ref({ amount: null as number | null, reason: "", applyNow: true });
const clientKey = ref("");
const saving = ref(false);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.value = { amount: null, reason: "", applyNow: true };
    clientKey.value = crypto.randomUUID();
  },
  { immediate: true },
);
const canAsk = computed(() => (form.value.amount || 0) > 0 && !!form.value.reason.trim() && !!props.memberId);

async function ask() {
  if (!canAsk.value || saving.value || !props.orgId) return;
  saving.value = true;
  try {
    await $fetch("/api/org/money/credits", {
      method: "POST",
      body: {
        orgId: props.orgId,
        memberId: props.memberId,
        amount: form.value.amount,
        reason: form.value.reason.trim(),
        applyNow: form.value.applyNow,
        clientKey: clientKey.value,
      },
    });
    toast.success("Sent to the board");
    emit("asked");
    emit("update:open", false);
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Could not ask for the credit");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet :open="open" title="Issue a Credit" :description="name ? `For ${name}` : undefined" size="sm" :persistent="saving" @update:open="emit('update:open', $event)">
    <form id="credit-form" class="space-y-4 p-1" novalidate data-testid="credit-form" @submit.prevent="ask">
      <div class="space-y-1.5">
        <Label for="credit-amount">Amount</Label>
        <div class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
          <AppInput id="credit-amount" v-model.number="form.amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" class="pl-7" />
        </div>
      </div>
      <div class="space-y-1.5">
        <Label for="credit-reason">Reason</Label>
        <AppInput id="credit-reason" v-model="form.reason" placeholder="Why this household gets a credit" />
      </div>
      <label class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="form.applyNow" type="checkbox" />
        Apply it to what they owe now
      </label>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" :disabled="saving" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton type="submit" form="credit-form" :disabled="!canAsk || saving" data-testid="credit-submit">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        Ask the Board
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
