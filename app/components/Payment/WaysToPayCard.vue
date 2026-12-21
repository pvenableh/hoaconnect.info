<!--
  WaysToPayCard — "Ways to pay" on a bill (docs/spec-payment-options.md §6.3),
  drawn from the one builder's answer. The same card on the bill page, the pay
  sheet, a pay link and the settings preview. A group's "I've Sent It" is offered
  only where `canSend` says the caller is the household.
-->
<script setup lang="ts">
import { formatCalendarDay } from "#core/shared/calendar-day";
import { dollars, type PayGroup, type SendTo, type WaysToPay } from "#core/shared/payments/ways";

const props = defineProps<{
  ways: WaysToPay;
  /** A pay-to account's code image, when the caller can load one. */
  qrUrl?: (payToId: string) => string | null;
  canSend?: boolean;
  /** Where the page already takes the payment online, that section is not repeated. */
  hideOnline?: boolean;
  /** "$350.00 by Zelle, sent Dec 18, on its way", per pay-to account, with an Undo. */
  sent?: Record<string, { id: string; words: string }[]>;
}>();
const emit = defineEmits<{ send: [group: PayGroup]; undo: [noticeId: string] }>();

const shown = ref<Record<string, boolean>>({});
const METHOD: Record<SendTo["method"], string> = { zelle: "Zelle", check: "Check", bill_pay: "Bank bill pay" };
const groupTitle = (g: PayGroup) => `${g.label} ${dollars(g.cents)}`;
const importedWords = computed(() => {
  const b = props.ways.importedBalance;
  if (!b) return "";
  const day = formatCalendarDay(b.day, { month: "short", day: "numeric" }, b.day);
  return `Balance from ${b.from} as of ${day}: ${dollars(b.cents)}.`;
});
const qr = (s: SendTo) => (s.qr && props.qrUrl ? props.qrUrl(s.qr.payToId) : null);
</script>

<template>
  <section v-if="!ways.empty" class="ios-card p-4 space-y-4" data-testid="ways-to-pay">
    <h2 class="type-meta">Ways to pay</h2>

    <template v-for="section in ways.order" :key="section">
      <template v-if="section === 'groups'">
        <div v-for="g in ways.groups" :key="g.payToId" class="space-y-2" data-testid="ways-group">
          <h3 class="font-medium">{{ groupTitle(g) }}</h3>
          <ul class="space-y-3">
            <li v-for="s in g.sends" :key="s.method" class="space-y-1 text-sm">
              <p class="font-medium">{{ METHOD[s.method] }} <span class="type-meta">No fee</span></p>
              <template v-if="s.method === 'zelle'">
                <p class="flex flex-wrap items-center gap-1">
                  <span class="select-all break-all">{{ s.address }}</span>
                  <PaymentCopyButton :value="s.address!" label="Zelle address" />
                </p>
                <p v-if="s.name" class="type-meta">The bank shows “{{ s.name }}”.</p>
                <template v-if="qr(s)">
                  <AppButton type="button" variant="link" size="sm" class="h-auto p-0" @click="shown[g.payToId] = !shown[g.payToId]">
                    {{ shown[g.payToId] ? "Hide QR Code" : "Show QR Code" }}
                  </AppButton>
                  <div v-if="shown[g.payToId]">
                    <img :src="qr(s)!" :alt="`Zelle code for ${s.name || s.address}. The address is above.`" class="w-40 h-40 rounded-lg bg-white p-1" />
                    <p class="type-meta">Scan with your bank's app.</p>
                  </div>
                </template>
              </template>
              <template v-else>
                <p>{{ s.name }}</p>
                <p v-for="line in s.lines" :key="line" class="type-meta">{{ line }}</p>
                <p v-if="s.reference" class="flex flex-wrap items-center gap-1">
                  <span>Account reference {{ s.reference }}</span>
                  <PaymentCopyButton :value="s.reference" label="account reference" />
                </p>
              </template>
              <p v-if="s.memo" class="flex flex-wrap items-center gap-1">
                <span>Memo “{{ s.memo }}”</span>
                <PaymentCopyButton :value="s.memo" label="memo" />
              </p>
            </li>
          </ul>
          <p v-for="n in sent?.[g.payToId] ?? []" :key="n.id" class="text-sm flex flex-wrap items-center gap-1" data-testid="ways-sent">
            <span>{{ n.words }}</span>
            <AppButton type="button" variant="ghost" size="sm" @click="emit('undo', n.id)">Undo</AppButton>
          </p>
          <AppButton v-if="canSend" type="button" variant="outline" size="sm" data-testid="ways-sent-it" @click="emit('send', g)">I've Sent It</AppButton>
          <template v-if="canSend && g === ways.groups[0]">
            <GuideHint id="owner-memo" />
            <GuideHint id="owner-sent" />
          </template>
        </div>
      </template>

      <div v-else-if="section === 'online' && ways.online && !hideOnline" class="space-y-1 text-sm">
        <p class="font-medium">Online, card or bank <span v-if="ways.online.feeWords" class="type-meta">{{ ways.online.feeWords }}</span></p>
        <AppButton as="a" type="button" :href="ways.online.url" variant="outline" size="sm">Pay {{ dollars(ways.online.cents) }} Online</AppButton>
      </div>

      <div v-else-if="section === 'quickbooks'" class="space-y-1 text-sm">
        <p class="font-medium">Pay through QuickBooks</p>
        <p v-for="q in ways.quickbooks" :key="q.chargeId">
          <a :href="q.url" target="_blank" rel="noopener noreferrer" class="underline">{{ q.title }} {{ dollars(q.cents) }}</a>
        </p>
      </div>

      <div v-else-if="section === 'external' && ways.external" class="space-y-1 text-sm">
        <p class="font-medium">{{ ways.external.label }}</p>
        <p v-if="ways.external.instructions" class="whitespace-pre-line">{{ ways.external.instructions }}</p>
        <AppButton v-if="ways.external.url" as="a" type="button" :href="ways.external.url" target="_blank" rel="noopener noreferrer" variant="outline" size="sm">Open {{ ways.external.label }}</AppButton>
      </div>
    </template>

    <p v-if="ways.importedBalance" class="text-sm" data-testid="ways-imported">{{ importedWords }}</p>
    <p v-if="ways.other" class="text-sm whitespace-pre-line">{{ ways.other }}</p>
    <p v-if="ways.orderNote" class="type-meta">{{ ways.orderNote }}</p>
  </section>
</template>
