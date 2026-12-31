<!--
  EarlierYear — one past year of one home, as its owner sees it (package
  PB.7a, plan §2.7). Shared by My account's Earlier history and the board's
  preview as an owner, so the preview is exactly what the owner sees. Months
  with owed, paid and the day; a reference ledger's dated rows; the foot and
  the link to a balance brought forward. Reference only: no balance.

  A shared month may hold rows not labelled yet: the community's money in and
  out (totals only) with that part named, "No payment matched yet" instead of
  "Not paid", and a line asking an owner who paid to say so.
-->
<script setup lang="ts">
import type { EarlierNote, EarlierYear } from "#core/shared/money/earlier-history";
import { centsMoney, fdate } from "~/components/Bank/bank";

const props = defineProps<{ y: EarlierYear; notes?: EarlierNote[]; canNote?: boolean }>();
const emit = defineEmits<{ note: [] }>();

/** "Feb 2 (Zelle)", or the days when the month was paid more than once. */
const paidOn = (m: EarlierYear["months"][number]) =>
  m.payments.map((p) => `${fdate(p.date)} (${p.method})`).join(", ");
const myNotes = computed(() => (props.notes ?? []).filter((n) => n.year === props.y.year && n.unitId === props.y.unitId));
</script>

<template>
  <section class="space-y-3" :data-testid="`earlier-year-${y.year}`">
    <div class="space-y-1">
      <p class="type-card t-text">{{ y.title }} · {{ y.unitLabel }}</p>
      <p class="text-sm t-text-muted">{{ y.heading }}</p>
      <p v-if="y.ownedWords" class="type-meta t-text-muted">{{ y.ownedWords }}</p>
      <p v-if="y.updatedWords" class="type-meta t-text-muted" data-testid="earlier-updated">{{ y.updatedWords }}</p>
    </div>

    <!-- From bank statements: one line a month -->
    <div v-if="y.source === 'statements'" class="text-sm">
      <div class="hidden md:grid grid-cols-[10rem_8rem_8rem_1fr] gap-3 pb-1 type-micro t-text-muted">
        <span>Month</span><span class="text-right">Owed</span><span class="text-right">Paid</span><span>Paid on</span>
      </div>
      <ul class="divide-y">
        <li v-for="m in y.months" :key="m.month" class="py-2 grid grid-cols-[1fr_auto] md:grid-cols-[10rem_8rem_8rem_1fr] gap-x-3 gap-y-0.5" data-testid="earlier-month">
          <span class="t-text">{{ m.label }}<span v-if="m.partOwned" class="t-text-muted"> (part)</span></span>
          <span class="tabular-nums text-right t-text md:order-none">
            <span class="md:hidden">{{ centsMoney(m.paidCents) }} of </span><span class="hidden md:inline">{{ centsMoney(m.owedCents) }}</span><span class="md:hidden">{{ centsMoney(m.owedCents) }}</span>
          </span>
          <span class="hidden md:block tabular-nums text-right t-text">{{ centsMoney(m.paidCents) }}</span>
          <!-- allow-bare-empty: one month's payment status in a table cell, not an empty collection -->
          <span class="col-span-2 md:col-span-1 type-meta md:text-sm t-text-muted">
            {{ paidOn(m) || (m.owedCents ? (y.unmatched ? "No payment matched yet" : "Not paid") : "") }}
            <template v-if="m.owedParts.length"> · {{ m.owedParts.map((p) => `${p.title} ${centsMoney(p.cents)}`).join(" · ") }}</template>
          </span>
        </li>
        <li v-for="(x, i) in y.extras" :key="`x${i}`" class="py-2 flex items-baseline justify-between gap-3">
          <span class="t-text">{{ x.label }} <span class="type-meta t-text-muted">{{ fdate(x.date) }}</span></span>
          <span class="tabular-nums t-text">{{ centsMoney(x.cents) }}</span>
        </li>
      </ul>
    </div>

    <!-- From the earlier records: their own rows -->
    <ul v-else class="divide-y text-sm">
      <li v-for="(e, i) in y.entries" :key="i" class="py-2 flex items-baseline justify-between gap-3" data-testid="earlier-entry">
        <span class="min-w-0">
          <span class="block t-text truncate">{{ e.description }}</span>
          <span class="block type-meta t-text-muted">{{ fdate(e.date) }}</span>
        </span>
        <span class="shrink-0 tabular-nums text-right">
          <span v-if="e.chargedCents" class="block t-text">{{ centsMoney(e.chargedCents) }} charged</span>
          <span v-if="e.paidCents" class="block t-text">{{ centsMoney(e.paidCents) }} paid</span>
        </span>
      </li>
    </ul>

    <div class="pt-2 border-t space-y-1">
      <p class="text-sm t-text tabular-nums" data-testid="earlier-foot">
        <template v-if="y.source === 'statements' && y.title === String(y.year)">Year: owed {{ centsMoney(y.owedCents) }}, paid {{ centsMoney(y.paidCents) }}. </template>{{ y.footWords }}
      </p>
      <p v-if="y.laterWords" class="text-sm t-text-muted" data-testid="earlier-later">{{ y.laterWords }}</p>
      <p v-if="y.broughtForwardWords" class="text-sm t-text-muted" data-testid="earlier-carried">{{ y.broughtForwardWords }}</p>
    </div>

    <div v-if="y.community" class="pt-2 border-t space-y-1 text-sm" data-testid="earlier-community">
      <p class="type-micro t-text-muted">The community's money, {{ y.community.span }}</p>
      <p class="t-text tabular-nums">
        Money in {{ centsMoney(y.community.inCents) }}
        <span v-if="y.community.unlabelledInCents" class="text-warning">· includes {{ centsMoney(y.community.unlabelledInCents) }} not yet labelled</span>
      </p>
      <p class="t-text tabular-nums">
        Money out {{ centsMoney(y.community.outCents) }}
        <span v-if="y.community.unlabelledOutCents" class="text-warning">· includes {{ centsMoney(y.community.unlabelledOutCents) }} not yet labelled</span>
      </p>
    </div>

    <p v-if="y.unmatched" class="text-sm text-warning" data-testid="earlier-unmatched">Some money is not matched to a home yet. If you paid and it is not shown, tell us.</p>

    <ul v-if="myNotes.length" class="space-y-2" data-testid="earlier-notes">
      <li v-for="n in myNotes" :key="n.id" class="text-sm">
        <p class="t-text">You wrote<template v-if="n.sentAt"> on {{ fdate(n.sentAt) }}</template>: {{ n.note }}</p>
        <p v-if="n.answer" class="t-text-muted">The board answered<template v-if="n.answeredAt"> on {{ fdate(n.answeredAt) }}</template>: {{ n.answer }}</p>
        <p v-else class="t-text-muted">Waiting for the board.</p>
      </li>
    </ul>

    <!-- The board's preview shows the same, with nothing to press. -->
    <AppButton v-if="canNote || y.unmatched" variant="outline" size="sm" :disabled="!canNote" data-testid="earlier-something-wrong" @click="emit('note')">Something Looks Wrong</AppButton>
  </section>
</template>
