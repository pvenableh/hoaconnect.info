<!--
  CloseDepositSheet — close an open deposit with the day it went to the bank,
  the slip number and the bank's total (docs/spec-receivables.md §2, Decided 1).
  The bank total is compared with what the payments add up to and never
  forced: a difference is shown, not blocked. PATCH receivables/deposits/[id]
  with action `close`. A bottom sheet wrapping AppBottomSheet.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, dollarsToCents, errorOf, todayKey, type DepositRow } from "./receivables";

const props = defineProps<{ orgId: string; deposit: DepositRow | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: [] }>();

const depositDate = ref(todayKey());
const bankTotal = ref("");
const reference = ref("");
const saving = ref(false);
const error = ref("");

watch(
  () => [open.value, props.deposit?.id] as const,
  ([isOpen]) => {
    if (!isOpen) return;
    error.value = "";
    depositDate.value = todayKey();
    bankTotal.value = props.deposit ? props.deposit.total.toFixed(2) : "";
    reference.value = props.deposit?.reference ?? "";
  },
  { immediate: true },
);

const totalCents = computed(() => Math.round((props.deposit?.total ?? 0) * 100));
const bankCents = computed(() => (bankTotal.value.trim() === "" ? null : dollarsToCents(bankTotal.value) ?? (/^0(\.0{1,2})?$/.test(bankTotal.value.trim()) ? 0 : null)));
const bankBad = computed(() => bankTotal.value.trim() !== "" && bankCents.value == null);
const difference = computed(() => (bankCents.value == null ? null : bankCents.value - totalCents.value));

async function save() {
  if (!props.deposit || saving.value || bankBad.value) return;
  saving.value = true;
  error.value = "";
  try {
    await $fetch(`/api/org/receivables/deposits/${encodeURIComponent(props.deposit.id)}`, {
      method: "PATCH",
      body: {
        orgId: props.orgId,
        action: "close",
        depositDate: depositDate.value,
        ...(bankCents.value != null ? { bankTotal: bankCents.value / 100 } : {}),
        ...(reference.value.trim() ? { reference: reference.value.trim() } : {}),
      },
    });
    toast.success("Deposit closed");
    open.value = false;
    emit("done");
  } catch (e) {
    error.value = errorOf(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Close deposit" size="md">
    <form v-if="deposit" class="space-y-4" novalidate data-testid="close-deposit-sheet" @submit.prevent="save">
      <p class="text-sm t-text">
        {{ deposit.count }} {{ deposit.count === 1 ? "payment" : "payments" }} adding up to
        <strong class="tabular-nums">{{ centsMoney(totalCents) }}</strong>. A closed deposit takes no more payments.
      </p>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-1.5">
          <Label for="cd-date">Date deposited</Label>
          <DateInput id="cd-date" v-model="depositDate" :max="todayKey()" />
        </div>
        <div class="space-y-1.5">
          <Label for="cd-slip">Slip number</Label>
          <AppInput id="cd-slip" v-model="reference" maxlength="80" placeholder="Optional" />
        </div>
      </div>
      <div class="space-y-1.5">
        <Label for="cd-bank">Total on the slip or bank</Label>
        <div class="flex items-center gap-1.5">
          <span class="t-text-muted">$</span>
          <AppInput id="cd-bank" v-model="bankTotal" inputmode="decimal" placeholder="Optional" class="flex-1" data-testid="cd-bank" />
        </div>
        <p v-if="bankBad" class="text-xs text-destructive">Enter dollars with at most two decimals.</p>
        <p v-else-if="difference === 0" class="text-xs t-text-muted" data-testid="cd-difference">It matches the payments.</p>
        <p v-else-if="difference != null" class="text-xs t-text" data-testid="cd-difference">
          The bank total is {{ centsMoney(Math.abs(difference)) }} {{ difference < 0 ? "less" : "more" }} than the payments. You can still close it; the difference is recorded.
        </p>
      </div>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-full" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" class="rounded-full" :disabled="saving || bankBad || !deposit.count" data-testid="cd-save">
          <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Close Deposit
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
