<!--
  Transfers — money moved between the community's own accounts, in Past Years
  (docs/spec-bank-history-import.md §5). Pairs are confirmed all at once; a
  transfer whose other statement is not up yet waits; one that names an account
  that is not here is added, or left out. The worksheet does the writing.
-->
<script setup lang="ts">
import { accountLabel, fdate, money } from "~/components/Bank/bank";
import { transferTextOf } from "#core/shared/bank/transfer-text";
import { toCents, type PastRow, type YearAnswer } from "./past-years";

const props = defineProps<{
  rows: PastRow[];
  accounts: YearAnswer["accounts"];
  saving?: boolean;
  /** May add an account. */
  canAdd?: boolean;
  serverError?: string;
}>();
const emit = defineEmits<{
  /** One side of each pair. */
  confirm: [rowIds: string[]];
  "leave-out": [groups: Array<{ rowIds: string[]; note: string }>];
  "add-account": [last4: string];
}>();

const open = computed(() => props.rows.filter((r) => !r.lines.length));
const byMask = (last4: string) => props.accounts.find((a) => a.mask === last4) ?? null;
const labelOf = (id: string | null | undefined) => {
  const a = props.accounts.find((x) => x.id === id);
  return a ? accountLabel(a) : "Another account";
};

/** A pair counts once, whichever of its sides are shown here. */
const pairs = computed(() => {
  const seen = new Set<string>();
  return open.value.flatMap((r) => {
    const other = r.suggestion?.kind === "transfer" ? r.suggestion.otherRow : null;
    if (!other || seen.has(r.id)) return [];
    seen.add(r.id).add(other);
    const partner = props.rows.find((x) => x.id === other);
    const named = transferTextOf(r.name)?.last4;
    const there = partner ? labelOf(partner.account) : labelOf(named ? byMask(named)?.id : null);
    const here = labelOf(r.account);
    return [{ id: r.id, date: r.date, amount: Math.abs(r.amount), from: r.amount < 0 ? here : there, to: r.amount < 0 ? there : here }];
  });
});
const total = computed(() => pairs.value.reduce((s, p) => s + toCents(p.amount), 0) / 100);
const paired = computed(() => new Set(pairs.value.flatMap((p) => [p.id, props.rows.find((r) => r.id === p.id)?.suggestion?.otherRow ?? ""])));

/** Open rows that name an account and have no partner. */
const lone = computed(() =>
  open.value.flatMap((r) => {
    const t = paired.value.has(r.id) ? null : transferTextOf(r.name);
    return t ? [{ row: r, last4: t.last4, account: byMask(t.last4) }] : [];
  }),
);
const waiting = computed(() => {
  const by = new Map<string, { id: string; label: string; count: number }>();
  for (const l of lone.value) {
    if (!l.account || l.account.id === l.row.account) continue;
    const g = by.get(l.account.id) ?? { id: l.account.id, label: accountLabel(l.account), count: 0 };
    g.count += 1;
    by.set(l.account.id, g);
  }
  return [...by.values()];
});
const unknown = computed(() => {
  const by = new Map<string, { last4: string; into: string[]; out: string[] }>();
  for (const l of lone.value) {
    if (l.account) continue;
    const g = by.get(l.last4) ?? { last4: l.last4, into: [], out: [] };
    (l.row.amount > 0 ? g.into : g.out).push(l.row.id);
    by.set(l.last4, g);
  }
  return [...by.values()];
});

const transfersWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "transfer" : "transfers"}`;
const unknownText = (g: { last4: string; into: string[]; out: string[] }) => {
  const n = g.into.length + g.out.length;
  const way = !g.out.length ? "came from" : !g.into.length ? "went to" : "came from or went to";
  return `${transfersWord(n)} ${way} an account ending ${g.last4}, which is not in HOA Connect.`;
};
function leaveOut(g: { last4: string; into: string[]; out: string[] }) {
  const sides = [[g.into, "From"], [g.out, "To"]] as const;
  emit("leave-out", sides.flatMap(([ids, way]) => (ids.length ? [{ rowIds: [...ids], note: `${way} an account ending ${g.last4}, not in HOA Connect` }] : [])));
}
const shown = ref(false);
</script>

<template>
  <section v-if="pairs.length || waiting.length || unknown.length" class="ios-card p-4 space-y-4" data-testid="transfers">
    <div v-if="pairs.length" class="space-y-2" data-testid="transfer-pairs">
      <h3 class="text-sm font-medium t-text">Moved between your accounts</h3>
      <p class="text-sm t-text-muted tabular-nums">{{ transfersWord(pairs.length) }}, {{ money(total) }}. Each one left one account and reached another.</p>
      <div class="flex flex-wrap gap-2">
        <AppButton size="sm" :saving="saving" data-testid="transfers-confirm" @click="emit('confirm', pairs.map((p) => p.id))">Confirm All {{ pairs.length.toLocaleString("en-US") }}</AppButton>
        <AppButton size="sm" variant="ghost" :aria-expanded="shown" @click="shown = !shown">{{ shown ? "Hide Them" : "Show Them" }}</AppButton>
      </div>
      <ul v-if="shown" class="divide-y rounded-xl border text-sm tabular-nums" data-testid="transfer-list">
        <li v-for="p in pairs" :key="p.id" class="flex flex-wrap items-center gap-x-3 px-3 py-2">
          <span class="t-text-muted">{{ fdate(p.date) }}</span>
          <span class="min-w-0 flex-1 t-text">{{ p.from }} to {{ p.to }}</span>
          <span class="t-text">{{ money(p.amount) }}</span>
        </li>
      </ul>
    </div>
    <p v-for="w in waiting" :key="w.id" class="text-sm t-text-muted" data-testid="transfers-waiting">
      {{ transfersWord(w.count) }} {{ w.count === 1 ? "is" : "are" }} waiting for the statement of {{ w.label }}.
    </p>
    <div v-for="g in unknown" :key="g.last4" class="space-y-2" :data-unknown="g.last4">
      <p class="text-sm t-text">{{ unknownText(g) }}</p>
      <div class="flex flex-wrap gap-2">
        <AppButton v-if="canAdd" size="sm" variant="outline" @click="emit('add-account', g.last4)">Add That Account</AppButton>
        <AppButton size="sm" variant="ghost" :disabled="saving" @click="leaveOut(g)">Leave It Out</AppButton>
      </div>
    </div>
    <p v-if="serverError" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
  </section>
</template>
