<!--
  SentItSheet — "I've Sent It" (docs/spec-payment-options.md §6.3): how much,
  how and when. A notice only tells the board; no balance changes.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import type { PayGroup } from "#core/shared/payments/ways";
import { NOTICE_METHOD_LABELS, NOTICE_METHODS, type NoticeMethod } from "#core/shared/payments/notices";
import { localDay } from "#core/shared/billing/bills";

const props = defineProps<{ open: boolean; orgId: string; group: PayGroup | null }>();
const emit = defineEmits<{ close: []; sent: [] }>();

const saving = useSaving();
const form = ref({ amount: "", method: "zelle" as NoticeMethod, sentOn: localDay(), reference: "" });
/** One key per opening: a second tap or a retry is the same notice. */
const clientKey = ref("");

watch(
  () => props.open,
  (open) => {
    if (!open || !props.group) return;
    const left = props.group.cents - props.group.sentCents;
    clientKey.value = crypto.randomUUID();
    form.value = {
      amount: ((left > 0 ? left : props.group.cents) / 100).toFixed(2),
      method: props.group.sends[0]?.method ?? "zelle",
      sentOn: localDay(),
      reference: "",
    };
  },
  { immediate: true },
);

const over = computed(() => !!props.group && Math.round(Number(form.value.amount) * 100) > props.group.cents);

async function save() {
  await saving.run(async () => {
    try {
      await $fetch("/api/org/money/notices", {
        method: "POST",
        body: {
          orgId: props.orgId,
          amount: form.value.amount,
          method: form.value.method,
          sentOn: form.value.sentOn,
          reference: form.value.reference || null,
          payToId: props.group!.payToId,
          clientKey: clientKey.value,
        },
      });
      emit("sent");
      emit("close");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't tell the board"));
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="I've Sent It" description="This tells the board. Your balance changes when the money arrives." size="sm" @update:open="(v: boolean) => !v && emit('close')">
    <form :ref="saving.root" class="space-y-4" data-testid="sent-it-sheet" @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="sentAmount">Amount</Label>
        <AppInput id="sentAmount" v-model="form.amount" inputmode="decimal" />
        <p v-if="over" class="type-meta">That is more than you owe here. The rest stays as credit.</p>
      </div>
      <div class="space-y-1.5">
        <Label for="sentMethod">How you sent it</Label>
        <select id="sentMethod" v-model="form.method" class="w-full h-10 rounded-md border bg-transparent px-3">
          <option v-for="m in NOTICE_METHODS" :key="m" :value="m">{{ NOTICE_METHOD_LABELS[m].replace(/^./, (c) => c.toUpperCase()) }}</option>
        </select>
      </div>
      <div class="space-y-1.5">
        <Label for="sentOn">Day sent</Label>
        <DateInput id="sentOn" v-model="form.sentOn" :max="localDay()" />
      </div>
      <div class="space-y-1.5">
        <Label for="sentRef">Confirmation or check number (optional)</Label>
        <AppInput id="sentRef" v-model="form.reference" maxlength="80" />
      </div>
      <AppButton type="submit" class="h-11 w-full" :saving="saving.active.value" saving-label="Sending…">Tell the Board</AppButton>
    </form>
  </AppBottomSheet>
</template>
