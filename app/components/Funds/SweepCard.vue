<!--
  SweepCard — the guided sweep (docs/spec-fund-routing.md §6, package 6.3):
  "Move $640.00 from Operating checking ••4321 to Reserve savings ••6789",
  the payments behind it, and I Moved It, which records the move as a transfer
  for the board to approve. The server decides what is owed; this shows it.
  Nothing to move and nothing waiting: nothing is rendered.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

interface Item {
  fundId: string;
  fromFundId: string;
  toFundId: string;
  reason: "share_of_payments" | "returned_payment";
  owedCents: number;
  moveCents: number;
  waiting: { transferId: string; amountCents: number; movedOn: string | null; stage: "bank" | "approval" } | null;
  payments: Array<{ transactionId: string | null; name: string | null; date: string | null; cents: number }>;
  otherCents: number;
  since: string | null;
  fundName: string;
  fromName: string;
  toName: string;
  fromAccount: string | null;
  toAccount: string | null;
  needsAccount: boolean;
}
interface Answer { canMove: boolean; demo: boolean; items: Item[] }

const props = defineProps<{ orgId: string; version?: number }>();
const emit = defineEmits<{ moved: [] }>();
const { buildOrgPath } = useOrgNavigation();

const { data, refresh } = await useAsyncData(
  () => `fund-sweep-${props.orgId}`,
  () => $fetch<Answer>("/api/org/funds/sweep", { query: { orgId: props.orgId } }),
  { server: false, watch: [() => props.orgId], default: () => ({ canMove: false, demo: false, items: [] as Item[] }) }
);
watch(() => props.version, () => void refresh());
const items = computed(() => data.value?.items ?? []);
const keyOf = (i: Item) => `${i.fromFundId}-${i.toFundId}`;

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

function why(i: Item): string {
  if (i.reason === "returned_payment") return "A returned payment";
  const n = i.payments.length;
  if (!n) return `${i.fundName}'s money, held in ${i.fromName}`;
  return `${i.fundName}'s share of ${n === 1 ? "1 payment" : `${n} payments`}${i.since ? ` since ${fdate(i.since)}` : ""}`;
}

const open = reactive<Record<string, boolean>>({});
const saving = useSaving({ rows: true });
const failed = reactive<Record<string, string>>({});

async function moved(i: Item) {
  const key = keyOf(i);
  await saving.run(key, async () => {
    delete failed[key];
    try {
      const r = await $fetch<{ already: boolean }>("/api/org/funds/sweep/moved", {
        method: "POST",
        body: { orgId: props.orgId, fromFundId: i.fromFundId, toFundId: i.toFundId, amountCents: i.moveCents },
      });
      toast.success(r.already ? "That move is already recorded" : "Recorded. The board can approve it now.");
      await refresh();
      emit("moved");
    } catch (e: any) {
      failed[key] = failureReason(e, "That didn't work.");
      await refresh();
    }
  });
}
</script>

<template>
  <div v-if="items.length" class="space-y-4" data-testid="sweep">
    <section v-for="i in items" :key="keyOf(i)" class="ios-card p-4 sm:p-5 space-y-3" :data-sweep="i.fundId">
      <header class="space-y-1">
        <h2 class="type-card t-text">Move money to {{ i.toName }}</h2>
        <p v-if="i.waiting" class="text-sm t-text" data-testid="sweep-waiting">
          {{ money(i.waiting.amountCents) }} from {{ i.fromAccount ?? i.fromName }} to {{ i.toAccount ?? i.toName }}.
          <template v-if="i.waiting.movedOn">Moved {{ fdate(i.waiting.movedOn) }}, waiting for {{ i.waiting.stage === "bank" ? "the bank" : "approval" }}.</template>
          <template v-else>Proposed under Transfers, not recorded as moved yet.</template>
        </p>
        <p v-else class="text-sm t-text" data-testid="sweep-move">
          Move <strong class="tabular-nums">{{ money(i.moveCents) }}</strong> from {{ i.fromAccount ?? i.fromName }} to {{ i.toAccount ?? i.toName }}
        </p>
        <p v-if="!i.waiting" class="text-sm t-text-muted">{{ why(i) }}</p>
        <p v-if="!i.waiting && i.reason === 'returned_payment'" class="text-sm text-warning">
          Your state's law may limit taking money out of a reserve account. Check with your attorney; the board approves it first.
        </p>
        <p v-if="i.needsAccount" class="text-sm t-text-muted">
          <NuxtLink :to="buildOrgPath('/admin/bank')" class="underline">Add {{ i.fundName }}'s bank account</NuxtLink> to see when the money arrives.
        </p>
      </header>

      <ul v-if="open[keyOf(i)] && !i.waiting" class="divide-y rounded-xl border" data-testid="sweep-payments">
        <li v-for="(p, n) in i.payments" :key="p.transactionId ?? n" class="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm">
          <span class="min-w-0 truncate t-text">{{ p.name ?? "A payment" }}<span class="t-text-muted"> · {{ fdate(p.date) }}</span></span>
          <span class="shrink-0 tabular-nums t-text">{{ money(p.cents) }}</span>
        </li>
        <li v-if="i.otherCents > 0" class="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm">
          <span class="t-text-muted">Other money held for {{ i.toName }}</span>
          <span class="shrink-0 tabular-nums t-text">{{ money(i.otherCents) }}</span>
        </li>
      </ul>

      <div v-if="!i.waiting" class="flex flex-wrap items-center justify-end gap-2">
        <p v-if="data?.demo" class="mr-auto text-sm t-text-muted">Recording moves is off in the demo.</p>
        <AppButton
          v-if="i.payments.length"
          size="sm"
          variant="outline"
          class="min-h-11 sm:min-h-0"
          :aria-expanded="!!open[keyOf(i)]"
          @click="open[keyOf(i)] = !open[keyOf(i)]"
        >
          {{ open[keyOf(i)] ? "Hide Payments" : "See Payments" }}
        </AppButton>
        <AppButton v-if="data?.canMove && !data.demo" size="sm" class="min-h-11 sm:min-h-0" :saving="saving.is(keyOf(i))" data-testid="sweep-moved" @click="moved(i)">
          I Moved It
        </AppButton>
      </div>
      <p v-if="failed[keyOf(i)]" role="alert" class="text-sm text-destructive">{{ failed[keyOf(i)] }}</p>
    </section>
  </div>
</template>
