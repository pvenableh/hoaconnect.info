<!--
  PayoutPanel — one payout's record (docs/spec-payments-desk.md §7.3): where it
  went and when, the payments inside it, the other items, what each fund
  received and the bank row. A slide-over at the desk, a page on a phone
  (/admin/payouts/:id).
-->
<script setup lang="ts">
import type { FlipFromPayload } from "#core/app/composables/useFlipFromRow";
import { errorOf, fdate, money } from "~/components/Bank/bank";
import { PAYOUT_STATUS, payoutItemLabel, payoutTitle, usePayoutsVersion, type PayoutRecord } from "~/components/Bank/payouts";

const props = defineProps<{ id: string; mode?: string; flipFrom?: FlipFromPayload | null; page?: string | null }>();
defineEmits<{ close: [] }>();

const { selectedOrgId } = await useSelectedOrg();
const version = usePayoutsVersion();
const { data, status, error, refresh } = useAsyncData<PayoutRecord | null>(
  () => `payout-${selectedOrgId.value}-${props.id}`,
  async () => (selectedOrgId.value ? await $fetch<PayoutRecord>(`/api/org/money/payouts/${encodeURIComponent(props.id)}`, { query: { orgId: selectedOrgId.value } }) : null),
  { server: false, watch: [selectedOrgId, () => props.id, version], default: () => null },
);
const payout = computed(() => data.value?.payout ?? null);
const loading = computed(() => status.value === "idle" || status.value === "pending");
const paymentMeta = (p: PayoutRecord["payments"][number]) =>
  [p.unit, p.what, p.funds.join(", "), p.fee ? `fee ${money(p.fee)}` : ""].filter(Boolean).join(" · ");
</script>

<template>
  <AppSlideOverShell
    :title="payout ? payoutTitle(payout) : 'Payout'"
    :subtitle="payout?.arrivalDate ? `${payout.status === 'paid' ? 'Arrived' : 'Arrives'} ${fdate(payout.arrivalDate)}` : null"
    :page="page"
    @close="$emit('close')"
  >
    <div v-if="!data && loading" class="py-16 flex flex-col items-center gap-2">
      <span class="spinner-ios" role="status" aria-label="Loading the payout" />
      <p class="text-sm t-text-muted">Reading this payout from Stripe…</p>
    </div>
    <AppEmptyState v-else-if="!data || !payout" icon="lucide:banknote" title="Payout not available" :description="error ? errorOf(error) : 'It may belong to another community.'" size="sm">
      <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
    </AppEmptyState>
    <div v-else class="space-y-6" data-testid="payout-record">
      <div class="space-y-2">
        <p class="flex items-center gap-2 text-sm t-text">
          <span class="status-dot" :class="`status-dot--${PAYOUT_STATUS[payout.status].tone}`" aria-hidden="true" />
          {{ PAYOUT_STATUS[payout.status].label }}
        </p>
        <p v-if="payout.failureMessage" class="text-sm text-destructive">{{ payout.failureMessage }}</p>
        <!-- Our books against what Stripe paid (spec-payments-desk §18.3, books rule 17). -->
        <div v-if="data.clearing" class="space-y-1" data-testid="payout-clearing">
          <p class="flex items-start gap-2 text-sm t-text tabular-nums">
            <span class="status-dot mt-1.5" :class="`status-dot--${data.clearing.ok ? 'ok' : 'warn'}`" aria-hidden="true" />
            <span v-if="data.clearing.ok">Adds up: {{ money(data.clearing.paid) }} of payments less fees and refunds</span>
            <span v-else>Does not add up<template v-if="data.clearing.words">: {{ data.clearing.words }}</template></span>
          </p>
          <ul v-if="data.clearing.problems.length" class="pl-4 text-xs t-text-muted">
            <li v-for="m in data.clearing.problems" :key="m">{{ m }}</li>
          </ul>
        </div>
        <BankPayoutMatch v-if="selectedOrgId" :org-id="selectedOrgId" :payout="payout" :can-match="data.canMatch" />
      </div>

      <div v-if="data.itemsError" class="space-y-2">
        <p class="text-sm text-destructive">Stripe could not list this payout's payments.</p>
        <AppButton variant="outline" size="sm" @click="refresh()">Try Again</AppButton>
      </div>
      <p v-else-if="payout.routed" class="text-sm t-text-muted" data-testid="payout-routed">
        Each fund's money goes to its own bank account. This payout carried what these funds were owed that day.
      </p>
      <p v-else-if="!payout.itemsRead && !data.payments.length" class="text-sm t-text-muted">
        {{ payout.automatic ? "Its payments are listed once the payout is paid." : "This payout was made by hand, so Stripe does not list what is in it." }}
      </p>

      <section v-if="data.payments.length" class="space-y-2">
        <h3 class="type-card">Payments</h3>
        <AppGroupedList as="ul" aria-label="Payments in this payout">
          <li v-for="p in data.payments" :key="p.id">
            <AppGroupedRow :title="p.household" :meta="paymentMeta(p)" :trailing="money(p.gross)" />
          </li>
        </AppGroupedList>
      </section>

      <section v-if="data.items.length" class="space-y-2">
        <h3 class="type-card">Other items</h3>
        <AppGroupedList as="ul" aria-label="Other items in this payout">
          <li v-for="(i, n) in data.items" :key="`${i.ref}-${n}`">
            <AppGroupedRow :title="payoutItemLabel(i.type)" :trailing="money(i.amount)" />
          </li>
        </AppGroupedList>
      </section>

      <p v-if="data.funds.length" class="text-sm t-text tabular-nums" data-testid="payout-funds">
        {{ payout.routed ? "Sent to" : "By fund, after fees:" }} {{ data.funds.map((f) => `${f.name} ${money(f.amount)}`).join(" · ") }}
      </p>
    </div>
  </AppSlideOverShell>
</template>
