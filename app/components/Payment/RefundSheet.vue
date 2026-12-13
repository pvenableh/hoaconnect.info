<!--
  PaymentRefundSheet — Refund… on an online payment, by line
  (docs/spec-payments-desk.md §6.4, D-29). Each line at most what it still
  holds; the processing fee's share goes back pro rata, and may be refunded
  alone (a card fee on a debit card). Ask the Board posts to 4.4a's
  /api/org/money/refunds; nothing is written here.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { feeShare } from "#core/shared/billing/refund-lines";
import { formatCalendarDay } from "#core/shared/calendar-day";

const props = defineProps<{ open: boolean; orgId: string | null; transactionId: string | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; asked: [] }>();

interface Line { chargeId: string | null; title: string; fundName: string; heldCents: number }
interface Refundable {
  payment: { id: string; amountCents: number; date: string; memberName: string; card: boolean };
  refusal: string | null;
  waiting: boolean;
  lines: Line[];
  feeLeftCents: number;
  stripeFeeCents: number;
}

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const keyOf = (l: Line) => l.chargeId ?? "credit";

const data = ref<Refundable | null>(null);
const failed = ref("");
const ticked = ref<Record<string, boolean>>({});
const amounts = ref<Record<string, number | null>>({});
const reason = ref("");
const clientKey = ref("");
const saving = ref(false);

async function load() {
  data.value = null;
  failed.value = "";
  ticked.value = {};
  amounts.value = {};
  reason.value = "";
  clientKey.value = crypto.randomUUID();
  if (!props.orgId || !props.transactionId) return;
  try {
    const next = await $fetch<Refundable>("/api/org/money/refunds", { query: { orgId: props.orgId, transactionId: props.transactionId } });
    for (const l of next.lines) amounts.value[keyOf(l)] = l.heldCents / 100;
    data.value = next;
  } catch (e: any) {
    failed.value = e?.data?.message || "This payment could not be read.";
  }
}
watch(() => [props.open, props.transactionId], () => props.open && load(), { immediate: true });

/** Why nothing can be asked, in the spec's words. */
const blocked = computed(() => {
  const d = data.value;
  if (!d) return "";
  if (d.waiting) return "A refund of this payment is waiting on the board.";
  if (d.refusal) return d.refusal;
  if (!d.lines.length && !d.feeLeftCents) return "This payment has been refunded in full.";
  return "";
});

const centsOf = (l: Line) => (ticked.value[keyOf(l)] ? Math.round((Number(amounts.value[keyOf(l)]) || 0) * 100) : 0);
const over = computed(() => data.value?.lines.find((l) => centsOf(l) > l.heldCents) ?? null);
const linesCents = computed(() => (data.value?.lines ?? []).reduce((s, l) => s + centsOf(l), 0));
const heldCents = computed(() => (data.value?.lines ?? []).reduce((s, l) => s + l.heldCents, 0));
/** Untouched, the fee goes with the lines; ticked alone, it is the whole fee left (D-16). */
const feeChoice = ref<boolean | null>(null);
watch(data, () => (feeChoice.value = null));
const feeOn = computed(() => feeChoice.value ?? linesCents.value > 0);
const sentFee = computed(() => {
  const left = data.value?.feeLeftCents ?? 0;
  if (!feeOn.value || !left) return 0;
  return linesCents.value ? feeShare(left, linesCents.value, heldCents.value) : left;
});
const totalCents = computed(() => linesCents.value + sentFee.value);
const feeName = computed(() => (data.value?.payment.card ? "Card fee" : "Bank fee"));

const canAsk = computed(() => !blocked.value && !over.value && totalCents.value > 0 && !!reason.value.trim());

async function ask() {
  if (!canAsk.value || saving.value || !data.value) return;
  saving.value = true;
  try {
    await $fetch("/api/org/money/refunds", {
      method: "POST",
      body: {
        orgId: props.orgId,
        transactionId: data.value.payment.id,
        lines: data.value.lines.filter((l) => centsOf(l) > 0).map((l) => ({ chargeId: l.chargeId, cents: centsOf(l) })),
        feeCents: sentFee.value,
        reason: reason.value.trim(),
        clientKey: clientKey.value,
      },
    });
    toast.success("Sent to the board");
    emit("asked");
    emit("update:open", false);
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Could not ask for the refund");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet :open="open" title="Refund" size="md" :persistent="saving" @update:open="emit('update:open', $event)">
    <form id="refund-form" class="space-y-4 p-1" novalidate data-testid="refund-form" @submit.prevent="ask">
      <p v-if="failed" role="alert" class="text-sm text-destructive">{{ failed }}</p>
      <div v-else-if="!data" class="space-y-3" aria-busy="true"><div v-for="i in 3" :key="i" class="river-skeleton h-4 w-3/4" /></div>
      <template v-else>
        <p class="type-body t-text tabular-nums">
          {{ data.payment.memberName }} paid {{ usd(data.payment.amountCents) }} on {{ formatCalendarDay(data.payment.date) }}.
        </p>
        <p v-if="blocked" role="status" class="text-sm t-text-muted" data-testid="refund-blocked">{{ blocked }}</p>
        <template v-else>
          <ul class="divide-y rounded-xl border" aria-label="Lines to refund">
            <li v-for="l in data.lines" :key="keyOf(l)" class="flex items-center gap-3 px-3 py-2" data-testid="refund-line">
              <label class="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
                <input v-model="ticked[keyOf(l)]" type="checkbox" />
                <span class="min-w-0">
                  <span class="block truncate">{{ l.title }}</span>
                  <span class="block truncate t-text-muted">{{ l.fundName }} · {{ usd(l.heldCents) }}</span>
                </span>
              </label>
              <AppInput
                v-if="ticked[keyOf(l)]"
                v-model.number="amounts[keyOf(l)]"
                type="number"
                inputmode="decimal"
                min="0"
                step="0.01"
                class="w-28 text-right"
                :aria-label="`Amount to refund for ${l.title}`"
              />
            </li>
            <li v-if="data.feeLeftCents" class="flex items-center gap-3 px-3 py-2" data-testid="refund-fee">
              <label class="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
                <input type="checkbox" :checked="feeOn" @change="feeChoice = ($event.target as HTMLInputElement).checked" />
                <span class="min-w-0">
                  <span class="block">{{ feeName }}</span>
                  <span class="block t-text-muted">{{ usd(data.feeLeftCents) }} left<template v-if="linesCents && feeOn">, {{ usd(sentFee) }} goes back with these lines</template></span>
                </span>
              </label>
            </li>
          </ul>
          <p v-if="over" role="alert" class="text-sm text-destructive">{{ over.title }} holds only {{ usd(over.heldCents) }}.</p>
          <div class="space-y-1.5">
            <Label for="refund-reason">Reason</Label>
            <AppInput id="refund-reason" v-model="reason" placeholder="Why is it going back?" />
          </div>
          <p class="type-card flex justify-between tabular-nums" data-testid="refund-total" aria-live="polite">
            <span>Refund</span><span>{{ usd(totalCents) }}</span>
          </p>
          <p v-if="data.stripeFeeCents" class="text-sm t-text-muted">Stripe keeps its {{ usd(data.stripeFeeCents) }} fee.</p>
        </template>
      </template>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" :disabled="saving" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton type="submit" form="refund-form" :disabled="!canAsk || saving" data-testid="refund-submit">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        Ask the Board
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
