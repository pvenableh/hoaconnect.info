<script setup lang="ts">
/**
 * The pay sheet's body (docs/spec-payments-owner.md §2.4): the bills with a tick
 * each, "Pay a different amount", how to pay, the summary and Stripe's fields.
 * The server prices everything: the quote gives the lines, the fee and the
 * total, and one intent per sheet is updated as the owner changes their mind.
 * The pinned "Pay $X" is the sheet's (`foot`); it submits `#payment-form`.
 */
import { allBills, tickedChargeIds, tickedOwesCents, type Bill, type BillBook } from "#core/shared/billing/bills";
import { coversSentence } from "#core/shared/billing/covers";
import { STRIPE_MIN_CHARGE_CENTS } from "#core/shared/billing/fee-settings";
import type { Quote } from "#core/shared/billing/quote";
import type { ApplyOrder } from "#core/shared/funds/allocate";
import { formatCalendarDay } from "#core/shared/calendar-day";

const props = defineProps<{
  email: string;
  organizationId: string;
  /** The owner being paid for; null for the caller. */
  memberId?: string | null;
  returnUrl?: string;
  book: BillBook;
  order: ApplyOrder;
  /** Tick only this bill; otherwise every bill that is due. */
  focusBillKey?: string | null;
  today: string;
  /** Made when the sheet opened: a reopened sheet never reuses a paid intent. */
  sheetId: string;
}>();

export interface PayFoot {
  label: string;
  disabled: boolean;
}

const emit = defineEmits<{
  success: [paymentIntentId: string];
  error: [error: Error];
  done: [];
  /** The sheet's pinned button; null once paid. */
  foot: [foot: PayFoot | null];
  /** A link away from the sheet was followed. */
  leave: [];
}>();

type PayMethod = "us_bank_account" | "card";
const METHODS: Array<{ method: PayMethod; label: string }> = [
  { method: "us_bank_account", label: "Bank account" },
  { method: "card", label: "Card" },
];
interface Intent {
  id: string;
  clientSecret: string;
  livemode: boolean;
  method: PayMethod;
  connectAccountId: string | null;
}

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
const day = (d: string | null) => formatCalendarDay(d, { month: "short", day: "numeric" }, "");
const { buildOrgPath } = useOrgNavigation();

// --- The bills ------------------------------------------------------------
const bills = computed(() => allBills(props.book));
const ticked = ref(new Set<string>(props.focusBillKey ? [props.focusBillKey] : props.book.defaultTicked));
const isTicked = (b: Bill) => b.pinned === true || ticked.value.has(b.key);
function toggle(b: Bill) {
  const next = new Set(ticked.value);
  if (next.has(b.key)) next.delete(b.key);
  else next.add(b.key);
  ticked.value = next;
}

// What can be ticked, by unit: due bills, then the ones coming up.
const sections = computed(() =>
  props.book.groups
    .map((g) => {
      const open = g.bills.filter((b) => b.chargeIds.length && b.state !== "covered");
      return {
        key: g.bills[0]?.pinned ? "pinned" : (g.unitId ?? "-"),
        unit: props.book.byUnit && !g.bills[0]?.pinned ? (g.unitLabel ?? "Your account") : null,
        due: open.filter((b) => b.state !== "upcoming"),
        upcoming: open.filter((b) => b.state === "upcoming"),
      };
    })
    .filter((s) => s.due.length || s.upcoming.length),
);
const owesOf = (b: Bill) => b.lines.filter((l) => l.payable).reduce((s, l) => s + l.owesCents, 0);
const dueWords = (b: Bill) => {
  if (b.pinned) return "Always paid first";
  if (!b.dueDate) return "No due date";
  return b.dueDate === props.today ? "Due today" : `Due ${day(b.dueDate)}`;
};
// Why some bills are not in the list.
const notes = computed(() => {
  const out: string[] = [];
  for (const b of bills.value) {
    if (b.state === "on_its_way") out.push(b.dueDate ? `Your ${day(b.dueDate)} bank payment is on its way.` : `Your bank payment for ${b.title} is on its way.`);
    else if (b.state === "covered") out.push(`${b.title} is covered by your credit.`);
    else if (b.state === "not_online") out.push(`${b.title} is paid as your QuickBooks invoice says.`);
  }
  return [...new Set(out)];
});

// --- A different amount ---------------------------------------------------
const amountOpen = ref(false);
const amountText = ref("");
const chargeIds = computed(() => tickedChargeIds(props.book, ticked.value));
const tickedCents = computed(() => tickedOwesCents(props.book, ticked.value));
/** Null = everything ticked; NaN = not a number yet. */
const amountCents = computed<number | null>(() => {
  const raw = amountText.value.replace(/[$,\s]/g, "");
  if (!raw) return null;
  return /^\d*(\.\d{0,2})?$/.test(raw) && raw !== "." ? Math.round(Number(raw) * 100) : Number.NaN;
});
const amountError = computed(() => {
  const a = amountCents.value;
  if (a == null) return null;
  if (Number.isNaN(a)) return "Enter an amount, like 50.00.";
  if (a > tickedCents.value) return "That is more than these bills come to.";
  if (a < STRIPE_MIN_CHARGE_CENTS) return `The least you can pay online is ${money(STRIPE_MIN_CHARGE_CENTS)}.`;
  return null;
});

// --- The quote and the one intent -----------------------------------------
const method = ref<PayMethod>("us_bank_account");
const quotes = ref<Partial<Record<PayMethod, Quote>>>({});
const quote = ref<Quote | null>(null);
const cardPercentBps = ref(0);
const paymentInstructions = ref<string | null>(null);
const otherOpen = ref(false);
const intent = ref<Intent | null>(null);
const saveMethod = ref(true);
const busy = ref(true);
const error = ref<string | null>(null);
/** The server's refusal of the typed amount, shown under the field. */
const refused = ref<string | null>(null);
const notice = ref<string | null>(null);
const element = ref({ ready: false, submitting: false });
const done = ref<{ status: string; quote: Quote; sentence: string } | null>(null);

const reasonOf = (err: any): string =>
  (typeof err?.data?.message === "string" && err.data.message) ||
  (typeof err?.statusMessage === "string" && err.statusMessage) ||
  err?.message ||
  "Payment setup failed";

const baseBody = () => ({
  organizationId: props.organizationId,
  chargeIds: chargeIds.value,
  sheetId: props.sheetId,
  ...(amountCents.value != null ? { amountCents: amountCents.value } : {}),
  ...(props.memberId ? { memberId: props.memberId } : {}),
});

const description = () =>
  `HOA dues: ${bills.value.filter(isTicked).map((b) => b.title).join(", ")}`.slice(0, 200);

const showChanged = (next: Quote) => {
  quote.value = next;
  notice.value = `The amount changed to ${money(next.totalCents)}.`;
};

async function syncIntent(m: PayMethod, tries = 0): Promise<void> {
  try {
    const res = await $fetch<{ id: string; clientSecret: string; livemode?: boolean; connectAccountId?: string; quote?: Quote }>("/api/stripe/paymentintent", {
      method: "POST",
      body: {
        ...baseBody(),
        method: m,
        email: props.email,
        quoteTotalCents: quote.value!.totalCents,
        // "Use this next time", on by default (spec §3.2); 2.2b puts it behind its switch.
        saveMethod: saveMethod.value,
        description: description(),
        ...(intent.value ? { paymentIntentId: intent.value.id } : {}),
      },
    });
    intent.value = { id: res.id, clientSecret: res.clientSecret, livemode: res.livemode !== false, method: m, connectAccountId: res.connectAccountId ?? null };
    if (res.quote) quote.value = res.quote;
  } catch (err: any) {
    const data = err?.data?.data;
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "quote_changed" && data.quote) {
      showChanged(data.quote as Quote);
      return syncIntent(m, tries + 1);
    }
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "intent_not_updatable") {
      intent.value = null;
      return syncIntent(m, tries + 1);
    }
    throw err;
  }
}

// One run at a time, and only the latest choice is priced.
let latest = 0;
let chain: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
function reprice(wait = 0) {
  const mine = ++latest;
  clearTimeout(timer);
  busy.value = true;
  quote.value = null;
  error.value = null;
  refused.value = null;
  notice.value = null;
  if (!chargeIds.value.length || tickedCents.value <= 0 || amountError.value) {
    busy.value = false;
    return;
  }
  const go = () => {
    chain = chain.then(() => (mine === latest ? run(mine) : undefined));
  };
  if (wait) timer = setTimeout(go, wait);
  else go();
}

async function run(mine: number) {
  const m = method.value;
  try {
    const res = await $fetch<{ quotes: Array<{ method: PayMethod; quote: Quote }>; cardPercentBps?: number; paymentInstructions?: string | null }>(
      "/api/org/money/quote",
      { method: "POST", body: { ...baseBody(), options: METHODS.map((o) => ({ method: o.method })) } },
    );
    if (mine !== latest) return;
    quotes.value = Object.fromEntries(res.quotes.map((q) => [q.method, q.quote]));
    cardPercentBps.value = res.cardPercentBps ?? 0;
    paymentInstructions.value = res.paymentInstructions ?? null;
    quote.value = quotes.value[m] ?? null;
    if (quote.value) await syncIntent(m);
  } catch (err: any) {
    if (mine !== latest) return;
    const reason = err?.data?.data?.reason;
    quote.value = null;
    if (["nothing_due", "below_minimum", "over_balance"].includes(reason) && amountCents.value != null) refused.value = reasonOf(err);
    else error.value = reasonOf(err);
    emit("error", err instanceof Error ? err : new Error(reasonOf(err)));
  } finally {
    if (mine === latest) busy.value = false;
  }
}

watch(() => chargeIds.value.join(","), () => reprice());
watch(method, () => reprice());
watch(amountText, () => reprice(400));
onMounted(() => reprice());
onBeforeUnmount(() => clearTimeout(timer));

// D-A: a debit or prepaid card carries no card fee. Before the card is
// confirmed, the server reads its funding and re-prices the sheet's intent;
// the sheet shows the new amount. Returns the total the intent now holds.
async function repriceForCard(paymentMethodId: string): Promise<number> {
  const res = await $fetch<{ quote: Quote; intentAmountCents?: number }>("/api/org/money/quote", {
    method: "POST",
    body: { ...baseBody(), method: "card", paymentMethodId, ...(intent.value ? { paymentIntentId: intent.value.id } : {}) },
  });
  const was = quote.value?.totalCents ?? 0;
  quote.value = res.quote;
  if (res.quote.totalCents !== was) notice.value = `No card fee on this card. The total is ${money(res.quote.totalCents)}.`;
  return res.intentAmountCents ?? res.quote.totalCents;
}

// --- Words ----------------------------------------------------------------
const methodMeta = (m: PayMethod): string => {
  const q = quotes.value[m];
  if (!q) return "";
  if (q.feeCents <= 0) return "No fee";
  if (m === "us_bank_account") {
    const card = quotes.value.card;
    return `${money(q.feeCents)} fee${!card || q.feeCents <= card.feeCents ? " · Lowest fee" : ""}`;
  }
  const exact = q.feeCents === Math.round((q.subtotalCents * cardPercentBps.value) / 10000);
  return exact ? `${cardPercentBps.value / 100}% fee (${money(q.feeCents)})` : `${money(q.feeCents)} fee`;
};
const feeLabel = computed(() => (method.value === "us_bank_account" ? "Bank fee" : "Card fee"));

const covers = (q: Quote, paid: boolean) => {
  const reached = new Set(q.lines.map((l) => l.chargeId));
  return coversSentence(q.lines, {
    bills: bills.value,
    order: props.order,
    untouched: bills.value.filter((b) => isTicked(b) && !b.lines.some((l) => reached.has(l.chargeId))).map((b) => b.key),
    paid,
  });
};
const amountSentence = computed(() => (amountCents.value != null && quote.value && !amountError.value ? covers(quote.value, false) : null));

/** The done state's rows: each line named by its bill, and its unit when there are several. */
const doneLines = computed(() =>
  (done.value?.quote.lines ?? []).map((l) => {
    const bill = bills.value.find((b) => b.lines.some((x) => x.chargeId === l.chargeId));
    const label = bill?.lines.find((x) => x.chargeId === l.chargeId)?.label ?? l.title;
    const name = !bill || bill.title === label ? label : `${bill.title} · ${label}`;
    return { id: l.chargeId, name: props.book.byUnit && bill?.unitLabel ? `${bill.unitLabel} · ${name}` : name, cents: l.cents };
  }),
);

function handleSuccess(paymentIntentId: string, status: string) {
  const q = quote.value!;
  done.value = { status, quote: q, sentence: covers(q, true).sentence };
  emit("success", paymentIntentId);
}

const foot = computed<PayFoot | null>(() => {
  if (done.value) return null;
  const q = quote.value;
  return {
    label: element.value.submitting ? "Processing Payment..." : q ? `Pay ${money(q.totalCents)}` : "Pay",
    disabled: busy.value || !q || !intent.value || intent.value.method !== method.value || !element.value.ready || element.value.submitting,
  };
});
watch(foot, (f) => emit("foot", f), { immediate: true });
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Paid: shown in the sheet, not on another page. -->
    <div v-if="done" class="space-y-4 py-4" data-testid="pay-done">
      <div class="text-center">
        <Icon name="heroicons:check-circle" class="h-12 w-12 mx-auto mb-3 text-success" />
        <h2 class="type-section mb-1">{{ done.status === "succeeded" ? "Payment received" : "Payment on its way" }}</h2>
        <p class="text-sm t-text-secondary">
          {{ done.status === "succeeded" ? `${money(done.quote.totalCents)} was paid.` : `${money(done.quote.totalCents)} is being processed by your bank. It can take a few days; your balance updates when it clears.` }}
        </p>
        <p class="text-sm t-text mt-2" data-testid="pay-done-sentence">{{ done.sentence }}</p>
      </div>
      <AppGroupedList as="dl">
        <AppGroupedField v-for="l in doneLines" :key="l.id" :label="l.name" :value="money(l.cents)" data-testid="pay-done-line" />
        <AppGroupedField v-if="done.quote.feeCents > 0" :label="feeLabel" :value="money(done.quote.feeCents)" />
      </AppGroupedList>
      <AppButton type="button" class="w-full" @click="emit('done')">Done</AppButton>
    </div>

    <template v-else>
      <!-- The bills, a tick each. -->
      <div v-for="s in sections" :key="s.key" class="space-y-2" data-testid="pay-bill-group">
        <p v-if="s.unit" class="type-micro t-text-muted px-1">{{ s.unit }}</p>
        <template v-for="(list, i) in [s.due, s.upcoming]" :key="i">
          <p v-if="i === 1 && list.length" class="type-micro t-text-muted px-1">Coming up</p>
          <AppGroupedList v-if="list.length">
            <div v-for="b in list" :key="b.key" class="flex items-start" :data-bill="b.key">
              <!-- allow-raw-button: a whole bill row as one 44px checkbox -->
              <button
                type="button"
                :role="b.pinned ? undefined : 'checkbox'"
                :aria-checked="b.pinned ? undefined : isTicked(b)"
                :disabled="b.pinned"
                class="flex min-h-11 min-w-0 flex-1 items-start gap-3 py-3 pl-4 text-left"
                data-testid="pay-bill"
                @click="toggle(b)"
              >
                <Icon
                  v-if="!b.pinned"
                  :name="isTicked(b) ? 'lucide:square-check-big' : 'lucide:square'"
                  class="mt-0.5 h-5 w-5 shrink-0"
                  :class="isTicked(b) ? 't-text-accent' : 't-text-muted'"
                />
                <span class="min-w-0 flex-1">
                  <span class="flex justify-between gap-3">
                    <span class="type-card">{{ b.title }}</span>
                    <span class="type-card tabular-nums">{{ money(owesOf(b)) }}</span>
                  </span>
                  <span class="type-meta block">{{ dueWords(b) }}</span>
                  <template v-if="b.lines.length > 1">
                    <span v-for="l in b.lines" :key="l.chargeId" class="flex justify-between gap-3 pl-3 text-sm t-text-secondary">
                      <span class="min-w-0">{{ l.label }}</span>
                      <span class="tabular-nums">{{ money(l.owesCents) }}</span>
                    </span>
                  </template>
                </span>
              </button>
              <NuxtLink
                :to="buildOrgPath(`/payments/${b.lines[0]!.chargeId}`)"
                class="flex size-11 shrink-0 items-center justify-center t-text-muted"
                :aria-label="`Details of ${b.title}`"
                data-testid="pay-bill-details"
                @click="emit('leave')"
              >
                <Icon name="lucide:ellipsis" class="h-4 w-4" />
              </NuxtLink>
            </div>
          </AppGroupedList>
        </template>
      </div>
      <p v-for="n in notes" :key="n" class="text-sm t-text-muted px-1" data-testid="pay-note">{{ n }}</p>

      <AppGroupedList>
        <AppGroupedRow v-if="!amountOpen" button title="Pay a different amount" data-testid="pay-amount-open" @click="amountOpen = true" />
        <div v-else class="space-y-2 px-4 py-3">
          <label for="pay-amount" class="type-card block">Pay a different amount</label>
          <div class="flex items-center gap-2">
            <span class="t-text-secondary" aria-hidden="true">$</span>
            <AppInput id="pay-amount" v-model="amountText" inputmode="decimal" autocomplete="off" class="h-11 flex-1" data-testid="pay-amount" />
          </div>
          <p v-if="amountError || refused" class="text-sm text-destructive" role="alert" data-testid="pay-amount-error">{{ amountError || refused }}</p>
          <template v-else-if="amountSentence">
            <p class="text-sm t-text" role="status" data-testid="pay-covers">{{ amountSentence.sentence }}</p>
            <p v-if="amountSentence.orderNote" class="text-sm t-text-secondary">{{ amountSentence.orderNote }}</p>
          </template>
        </div>
      </AppGroupedList>

      <div class="space-y-2">
        <p id="pay-with" class="type-micro t-text-muted px-1">Pay with</p>
        <AppGroupedList role="radiogroup" aria-labelledby="pay-with">
          <!-- allow-raw-button: a whole method row as one 44px radio -->
          <button
            v-for="o in METHODS"
            :key="o.method"
            type="button"
            role="radio"
            :aria-checked="method === o.method"
            class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
            :data-testid="`pay-method-${o.method}`"
            @click="method = o.method"
          >
            <Icon :name="method === o.method ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="method === o.method ? 't-text-accent' : 't-text-muted'" />
            <span class="min-w-0 flex-1">
              <span class="type-card block">{{ o.label }}</span>
              <span v-if="methodMeta(o.method)" class="type-meta block">{{ methodMeta(o.method) }}</span>
            </span>
          </button>
        </AppGroupedList>
      </div>

      <div v-if="error" class="rounded-md t-bg-subtle p-4" role="alert" data-testid="pay-error">
        <p class="text-sm t-text-secondary">{{ error }}</p>
      </div>

      <!-- Stripe's fields: one intent for the sheet, updated as the choices change. -->
      <div v-if="!chargeIds.length" class="px-1 text-sm t-text-muted" data-testid="pay-nothing-ticked">Tick a bill to pay it.</div>
      <div v-else-if="busy && intent?.method !== method" class="flex justify-center py-8"><div class="spinner-ios" /></div>
      <PaymentStripeCard
        v-if="intent && intent.method === method"
        v-show="chargeIds.length"
        :key="`${intent.id}-${method}`"
        :payment-type="method"
        :amount="quote?.totalCents || tickedCents || 1"
        :email="email"
        :client-secret="intent.clientSecret"
        :livemode="intent.livemode"
        :stripe-account="intent.connectAccountId"
        in-place
        external-submit
        :return-url="returnUrl"
        :reprice="method === 'card' ? repriceForCard : undefined"
        @state="(s: { ready: boolean; submitting: boolean }) => (element = s)"
        @success="handleSuccess"
        @error="(e: Error) => emit('error', e)"
      />

      <AppGroupedList v-if="quote" as="dl" data-testid="pay-quote">
        <AppGroupedField v-if="amountCents == null" label="Bills" :value="money(quote.subtotalCents + quote.creditUsedCents)" />
        <AppGroupedField v-else label="Payment" :value="money(quote.subtotalCents)" />
        <AppGroupedField v-if="amountCents == null && quote.creditUsedCents > 0" label="Covered by your credit" :value="`−${money(quote.creditUsedCents)}`" data-testid="pay-credit-line" />
        <AppGroupedField v-if="quote.feeCents > 0" :label="feeLabel" :value="money(quote.feeCents)" data-testid="pay-fee-line" />
        <AppGroupedField v-else-if="quote.absorbedFeeCents > 0 && quote.feeReason === 'community_pays'" :label="feeLabel" value="Covered by your community" data-testid="pay-fee-line" />
        <AppGroupedField label="Total" :value="money(quote.totalCents)" strong data-testid="pay-total" />
      </AppGroupedList>
      <p v-if="notice" class="text-sm t-text px-1" role="status" data-testid="pay-notice">{{ notice }}</p>

      <!-- The way to pay with no fee: the community's own instructions (a check). -->
      <AppGroupedList v-if="quote && quote.feeCents > 0 && paymentInstructions">
        <AppGroupedRow button title="Other ways to pay" :aria-expanded="otherOpen" data-testid="pay-other-ways" @click="otherOpen = !otherOpen" />
        <p v-if="otherOpen" class="whitespace-pre-line px-4 py-3 text-sm t-text-secondary" data-testid="pay-no-fee-way">To pay with no fee: {{ paymentInstructions }}</p>
      </AppGroupedList>
    </template>
  </div>
</template>
