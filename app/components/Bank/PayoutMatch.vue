<!--
  PayoutMatch — the confirm control for one payout (docs/spec-payments-desk.md
  §7.3): the one bank row that fits with Confirm Match, a pick list when
  several do, and "Not in the bank yet" when none does. A person confirms.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate, money } from "./bank";
import { usePayoutsVersion, type Payout } from "./payouts";

const props = defineProps<{ orgId: string; payout: Payout; canMatch: boolean }>();

const version = usePayoutsVersion();
const picked = ref("");
// A reread brings new objects: keep the person's pick while it is still offered.
watch(
  () => props.payout.candidates,
  (c) => {
    if (!c.some((x) => x.transactionId === picked.value)) picked.value = c[0]?.transactionId ?? "";
  },
  { immediate: true },
);
const words = (c: Payout["candidates"][number]) => `${money(c.amount)} on ${c.accountName ?? "the account"} ${fdate(c.date)}`;

const saving = useSaving();
async function confirmMatch() {
  if (!picked.value) return;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/bank/matches/payout", { method: "POST", body: { orgId: props.orgId, transactionId: picked.value, payoutId: props.payout.id } });
      toast.success("Payout matched");
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      version.value += 1;
    }
  });
}
</script>

<template>
  <p v-if="payout.matched" class="flex items-center gap-1.5 text-xs text-success" data-testid="payout-matched">
    <Icon name="lucide:circle-check" class="size-3.5" aria-hidden="true" />
    Seen at the bank {{ fdate(payout.matched.date) }}
  </p>
  <p v-else-if="!payout.candidates.length" class="text-xs t-text-muted">Not in the bank yet</p>
  <div v-else class="flex flex-wrap items-center gap-2 text-xs t-text-muted" data-testid="payout-candidates">
    <span v-if="payout.candidates.length === 1" class="tabular-nums">Looks like {{ words(payout.candidates[0]!) }}</span>
    <select v-else v-model="picked" class="px-2 py-1 border rounded-md bg-background tabular-nums" aria-label="Which bank row is this payout">
      <option v-for="c in payout.candidates" :key="c.transactionId" :value="c.transactionId">{{ words(c) }}</option>
    </select>
    <AppButton v-if="canMatch" size="sm" variant="outline" :saving="saving.is()" @click="confirmMatch">Confirm Match</AppButton>
  </div>
</template>
