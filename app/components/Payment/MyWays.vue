<!--
  MyWays — the household's ways to pay with "I've Sent It" and Undo, for the
  bill pages and the pay sheet (docs/spec-payment-options.md §6.3). With `payer`
  it shows an owner's ways to their representative, who sends no notice.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import type { PayGroup, WaysToPay } from "#core/shared/payments/ways";
import { noticeWords } from "#core/shared/payments/notices";

export interface MyNotice {
  id: string;
  payToId: string | null;
  method: string;
  amount: number;
  sent_on: string;
}

const props = defineProps<{ orgId: string; ways: WaysToPay; notices?: MyNotice[]; payer?: string | null; demo?: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const openGroup = ref<PayGroup | null>(null);
/** A notice naming no account shows under the first group, where its money is counted. */
const sent = computed(() => {
  const out: Record<string, { id: string; words: string }[]> = {};
  for (const n of props.notices ?? []) {
    const id = n.payToId ?? props.ways.groups[0]?.payToId;
    if (id) (out[id] ??= []).push({ id: n.id, words: noticeWords(n) });
  }
  return out;
});
const qrUrl = (payToId: string) =>
  `/api/org/money/pay-to/${encodeURIComponent(payToId)}/qr.png?orgId=${encodeURIComponent(props.orgId)}${props.payer ? `&payer=${encodeURIComponent(props.payer)}` : ""}`;

async function undo(id: string) {
  try {
    await $fetch(`/api/org/money/notices/${id}/withdraw`, { method: "POST", body: { orgId: props.orgId } });
    emit("changed");
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't undo that"));
  }
}
</script>

<template>
  <PaymentWaysToPayCard :ways="ways" :qr-url="qrUrl" :sent="sent" :can-send="!payer && !demo" hide-online @send="(g: PayGroup) => (openGroup = g)" @undo="undo" />
  <PaymentSentItSheet v-if="openGroup" :open="true" :org-id="orgId" :group="openGroup" @close="openGroup = null" @sent="emit('changed')" />
</template>
