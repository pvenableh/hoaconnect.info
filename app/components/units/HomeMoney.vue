<!--
  UnitsHomeMoney — "Money on this home" on the unit's record
  (docs/spec-payments-desk.md §17.4): what is owed, grouped by who it is billed
  to, so a seller's unpaid charges stay in view after a sale. A row opens that
  household's charges on this home; a former owner's charge with nothing paid
  can be asked to move to the current owner (the board decides). Money read
  only: the page mounts it for `money:read`, and GET units/:id/money checks
  again. Hidden where the community has no receivables (404).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import type { UnitMoney, UnitMoneyRow } from "#core/shared/money/unit-money";
import { formatBalance } from "#core/shared/units/unit-tiles";
import { Skeleton } from "@/components/ui/skeleton";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; unitId: string; canEnter?: boolean; version?: number }>();

const { data, status, error, refresh } = useAsyncData(
  () => `unit-money-${props.unitId}`,
  () => $fetch<UnitMoney>(`/api/org/units/${props.unitId}/money`, { query: { orgId: props.orgId } }),
  { server: false, watch: [() => props.unitId, () => props.orgId, () => props.version], default: () => null },
);
// Only until it has answered: a reread keeps the list, and the sheet over it, on screen.
const pending = computed(() => (status.value === "idle" || status.value === "pending") && !data.value);
const off = computed(() => (error.value as { statusCode?: number } | null)?.statusCode === 404);

const day = (v?: string | null) => {
  const d = calendarDayOf(v);
  return d ? formatCalendarDay(d) : "";
};
const money = (c: number) => formatBalance(c / 100);
const roleOf = (r: UnitMoneyRow) =>
  r.current ? (r.ownerUntil ? `Owner until ${day(r.ownerUntil)}` : "Owner") : r.ownerUntil ? `Owner until ${day(r.ownerUntil)}` : "Not an owner";

const shownId = ref("");
const shown = computed(() => data.value?.open.find((r) => r.memberId === shownId.value) ?? null);
const sheetOpen = computed({ get: () => !!shown.value, set: (v) => { if (!v) shownId.value = ""; } });
/** Where a former owner's charge can be asked to move. */
const newOwners = computed(() => (shown.value && !shown.value.current ? (data.value?.open.filter((r) => r.current) ?? []) : []));

const { prompt } = useConfirm();
async function askMove(chargeId: string, title: string, to: UnitMoneyRow) {
  const reason = await prompt({
    title: `Ask to move “${title}” to ${to.name}?`,
    body: "The board decides. Nothing changes until it is approved.",
    label: "Why it should move",
    confirmLabel: "Ask to Move",
    required: true,
    maxLength: 1000,
    save: async (text) => {
      try {
        await $fetch(`/api/org/money/charges/${chargeId}/move`, { method: "POST", body: { orgId: props.orgId, member: to.memberId, reason: text.trim() } });
      } catch (e: any) {
        throw new Error(failureReason(e, "That didn't go through. Try again."), { cause: e });
      }
    },
  });
  if (reason === null) return;
  toast.success("Sent to the board for approval");
  await refresh();
}
</script>

<template>
  <section v-if="!off" class="space-y-2" aria-label="Money on this home" data-testid="unit-money">
    <h2 class="type-meta px-4">Money on this home</h2>

    <div v-if="pending" class="space-y-2" role="status" aria-label="Loading this home's money">
      <Skeleton v-for="n in 3" :key="n" class="h-12 w-full rounded-xl" />
    </div>
    <div v-else-if="error || !data" class="ios-card p-4 space-y-2">
      <p class="text-sm t-text-muted">Could not load this home's money.</p>
      <AppButton variant="outline" size="sm" @click="refresh()">Try Again</AppButton>
    </div>
    <template v-else>
      <AppGroupedList v-if="data.totalCents > 0" as="ul">
        <li v-for="r in data.open" :key="r.memberId" data-testid="unit-money-row">
          <AppGroupedRow
            :title="r.name"
            :meta="roleOf(r)"
            :trailing="money(r.owedCents)"
            :status="r.owedCents > 0 ? 'bad' : undefined"
            :status-label="r.owedCents > 0 ? 'Owes' : undefined"
            :button="r.charges.length > 0"
            @click="r.charges.length && (shownId = r.memberId)"
          />
        </li>
      </AppGroupedList>
      <p v-else class="ios-card p-4 text-sm t-text-muted" data-testid="unit-money-none">Nothing is owed on this home.</p>
      <p v-if="data.heldCreditCents > 0" class="type-meta px-4" data-testid="unit-money-credit">
        {{ money(data.heldCreditCents) }} held as credit for this home.
      </p>
    </template>

    <AppBottomSheet v-model:open="sheetOpen" :title="shown?.name ?? 'Household'" :detents="['medium', 'large']" :confirm-discard="false">
      <div v-if="shown && data" class="space-y-3" data-testid="unit-money-sheet">
        <p class="type-meta">{{ roleOf(shown) }} · owes {{ money(shown.owedCents) }} on {{ data.unit.label }}</p>
        <ul class="divide-y rounded-xl border">
          <li v-for="c in shown.charges" :key="c.id" class="space-y-2 p-3">
            <div class="flex items-baseline justify-between gap-3">
              <div class="min-w-0">
                <p class="text-sm font-medium t-text">{{ c.title }}</p>
                <p v-if="c.due" class="type-meta">Due {{ day(c.due) }}</p>
              </div>
              <p class="text-sm tabular-nums t-text">{{ money(c.remainingCents) }}</p>
            </div>
            <div v-if="canEnter && c.movable && newOwners.length" class="flex flex-wrap gap-2">
              <AppButton v-for="o in newOwners" :key="o.memberId" variant="outline" size="sm" @click="askMove(c.id, c.title, o)">
                Ask to Move to {{ o.name }}
              </AppButton>
            </div>
          </li>
        </ul>
      </div>
    </AppBottomSheet>
  </section>
</template>
