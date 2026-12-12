<script setup lang="ts">
/**
 * The one-time offer after a payment (docs/spec-payments-owner.md §4.5): the
 * owner's own payment, eligible, autopay off, not answered before. Not Now and
 * turning it on are remembered on this device (D-10).
 */
import type { AutopayView } from "#core/shared/billing/autopay-view";

const props = defineProps<{
  orgId: string;
  /** The saved method that paid; null when a new one was typed in. */
  paidWith: string | null;
  method: "us_bank_account" | "card";
}>();

const view = ref<AutopayView | null>(null);
const answered = ref(false);
const sheetOpen = ref(false);
/** Kept once opened, so the sheet closes itself after the offer is answered. */
const opened = ref(false);
function accept() {
  opened.value = true;
  sheetOpen.value = true;
}
let timer: ReturnType<typeof setTimeout> | undefined;

const key = (memberId: string) => `autopay-offer:${props.orgId}:${memberId}`;
function remember() {
  if (view.value?.memberId) localStorage.setItem(key(view.value.memberId), "1");
  answered.value = true;
}

async function load() {
  const res = await $fetch<AutopayView>("/api/org/money/autopay", { query: { orgId: props.orgId } }).catch(() => null);
  if (!res) return;
  view.value = res;
  if (res.memberId && localStorage.getItem(key(res.memberId))) answered.value = true;
}

onMounted(async () => {
  await load();
  // A method typed in just now is saved by Stripe's webhook a moment later.
  if (!props.paidWith && view.value?.eligible && !view.value.on) timer = setTimeout(load, 4000);
});
onBeforeUnmount(() => clearTimeout(timer));

/** The method just used, when it is saved. */
const just = computed(() => {
  const list = view.value?.methods ?? [];
  if (props.paidWith) return list.find((m) => m.id === props.paidWith) ?? null;
  return list.filter((m) => m.type === props.method).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0] ?? null;
});
const shown = computed(() => !!view.value?.eligible && !view.value.on && !answered.value);
</script>

<template>
  <div v-if="shown" class="ios-card space-y-3 p-4" data-testid="autopay-offer">
    <div>
      <p class="type-card">Pay automatically next time?</p>
      <p class="type-meta">
        We'll charge {{ just ? just.label : "the account you choose" }} on each due date. You can turn it off any time.
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <AppButton type="button" class="h-11 flex-1" data-testid="autopay-offer-yes" @click="accept">Turn On Autopay</AppButton>
      <AppButton type="button" variant="outline" class="h-11" data-testid="autopay-offer-no" @click="remember">Not Now</AppButton>
    </div>
  </div>
  <PaymentAutopaySheet v-if="opened" :open="sheetOpen" :org-id="orgId" :preselect="just?.id ?? null" @close="sheetOpen = false" @saved="remember" />
</template>
