<!--
  PaymentBalanceLines — the owner's balance as three lines and what is left to
  pay (docs/spec-payments-owner.md §5A.3). Every line shows, even at $0.00, and
  the words come from `balanceLineLabels`, so every screen says the same. Each
  figure opens its rows. The default slot adds rows under them (My account);
  with nothing ever charged only those show.
-->
<script setup lang="ts">
import { balanceLineLabels, UNAPPLIED_HELP, UNAPPLIED_HELP_QUICKBOOKS, type BalanceLineKey, type OwnerBalance } from "#core/shared/money/owner-balance";

const props = defineProps<{
  balance: OwnerBalance;
  /** Where the figures' rows are: My account, or the ledger on that page. Without it (a pay link) the figures open nothing. */
  href?: string;
  /** Without the help line: the payments page. */
  compact?: boolean;
  /** What the member says they sent ("I've Sent It"), in cents: apart from bank payments in flight. */
  toldCents?: number;
}>();

const NuxtLink = resolveComponent("NuxtLink");
const words = computed(() => balanceLineLabels(props.balance));
const help = computed(() => (props.balance.asOf.source === "app" ? UNAPPLIED_HELP : UNAPPLIED_HELP_QUICKBOOKS));
const tone = (key: BalanceLineKey) => (key === "left" ? "t-text font-semibold" : key === "posted" ? "t-text" : "t-text-secondary");
</script>

<template>
  <AppGroupedList data-testid="balance-lines">
    <template v-if="balance.everCharged">
      <component
        :is="line.key === 'left' || !href ? 'div' : NuxtLink"
        v-for="line in words.lines"
        :key="line.key"
        v-bind="line.key === 'left' || !href ? {} : { to: href }"
        class="flex min-h-11 items-center justify-between gap-4 px-4 py-3 text-sm"
        :class="line.key === 'left' || !href ? '' : 'ios-press'"
        :data-line="line.key"
      >
        <span class="min-w-0">
          <span class="block t-text-muted">{{ line.label }}</span>
          <span v-if="line.key === 'unapplied' && !compact && balance.unappliedCents > 0" class="type-meta block" data-testid="balance-help">{{ help }}</span>
        </span>
        <span class="shrink-0 text-right tabular-nums" :class="tone(line.key)">{{ line.value }}</span>
      </component>
      <div v-if="words.notes.length" class="space-y-1 px-4 py-3" data-testid="balance-notes">
        <p v-for="n in words.notes" :key="n.key" class="type-meta" :class="n.warn ? 'text-warning' : ''" :data-note="n.key">{{ n.text }}</p>
      </div>
    </template>
    <div v-if="toldCents" class="flex min-h-11 items-center justify-between gap-4 px-4 py-3 text-sm" data-testid="balance-told">
      <span class="t-text-muted">Payments on their way (you told us)</span>
      <span class="shrink-0 tabular-nums t-text-secondary">{{ new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(toldCents / 100) }}</span>
    </div>
    <slot />
  </AppGroupedList>
</template>
