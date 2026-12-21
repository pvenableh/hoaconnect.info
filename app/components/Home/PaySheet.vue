<script setup lang="ts">
/**
 * HomePaySheet — the one pay sheet, opened by the home, Payments and a charge's
 * page (docs/spec-payments-owner.md §2.4). It reads the caller's bills and
 * shows `PaymentMethods`, or why nothing can be paid. A representative pays one
 * owner at a time ("Paying for", §2.5). Stripe confirms by webhook, so `paid`
 * asks the caller to read again shortly.
 *
 * A home with a bill past due can ask the board for a payment plan from here
 * (docs/spec-payment-plans.md §8.1): this sheet closes and the ask opens. With
 * `planId`, or "Pay off the plan", every bill of the plan is ticked.
 */
import { allBills, localDay, payerBooks, tickedOwesCents, type MyChargesResponse } from "#core/shared/billing/bills";
import { planBillKeys, planOffers, type PlanOfferPlace } from "#core/shared/billing/payment-plan-view";
import type { MyMethod } from "#core/shared/billing/saved-methods";
import type { WaysToPay } from "#core/shared/payments/ways";
import type { MyNotice } from "../Payment/MyWays.vue";
import type { PayFoot } from "../Payment/Methods.vue";

const props = defineProps<{
  open: boolean;
  /** Tick only the bill holding this charge; null = every bill that is due. */
  focusChargeId?: string | null;
  /** Representatives: whose bills; "self" by default. */
  payerKey?: string;
  /** Paying off a payment plan: tick every bill of its payments. */
  planId?: string | null;
}>();
const emit = defineEmits<{ close: []; paid: []; asked: [] }>();

const { user } = useDirectusAuth();
// The community in view (useSelectedOrg keeps it in this state).
const orgId = useState<string | null>("selectedOrgId");
// Its name, under the title: which community this pays (from the memberships
// useSelectedOrg already loaded, so the sheet asks nothing more).
const { data: memberships } = useNuxtData<Array<{ organization?: { id?: string; name?: string } | null }>>("user-members");
const orgName = computed(() => (memberships.value ?? []).find((m) => m?.organization?.id === orgId.value)?.organization?.name ?? "");
const data = ref<MyChargesResponse | null>(null);
const failed = ref(false);
/** The caller's saved methods: offered first in "Pay with". */
const saved = ref<MyMethod[]>([]);
const payer = ref("self");
const sheetId = ref("");
const today = ref(localDay());
const foot = ref<PayFoot | null>(null);
const paid = ref(false);
/** Nothing to pay, but dues to pay ahead (spec §2.9.3): the sheet offers only that. */
const aheadOnly = ref(false);
/** The plan being paid off. */
const payOff = ref<string | null>(null);
/** "Ask for a payment plan" was chosen: the ask sheet, after this one closes. */
const asking = ref<(PlanOfferPlace & { demo: boolean }) | null>(null);

watch(
  () => props.open,
  async (open) => {
    data.value = null;
    failed.value = false;
    foot.value = null;
    paid.value = false;
    aheadOnly.value = false;
    payOff.value = props.planId ?? null;
    if (!open) return;
    asking.value = null;
    const sheet = crypto.randomUUID();
    sheetId.value = sheet;
    today.value = localDay();
    try {
      if (!orgId.value) throw new Error("No community selected");
      const [res, mine] = await Promise.all([
        $fetch<MyChargesResponse>("/api/org/money/my-charges", { query: { orgId: orgId.value } }),
        // Without them the sheet still pays by a new bank or card.
        $fetch<{ methods: MyMethod[] }>("/api/org/money/my-methods", { query: { orgId: orgId.value } }).catch(() => ({ methods: [] as MyMethod[] })),
      ]);
      // A sheet closed and opened again while reading: the later read wins.
      if (sheetId.value !== sheet) return;
      const books = payerBooks(res, today.value);
      const focused = props.focusChargeId ? books.find((b) => billKeyOf(b.book, props.focusChargeId!)) : undefined;
      const wanted = (props.planId ? planBillKeys(books, props.planId)?.payerKey : null) ?? focused?.payerKey ?? props.payerKey ?? "self";
      // With nothing of their own, a representative starts on the owner who has.
      payer.value = books.find((b) => b.payerKey === wanted && allBills(b.book).length)?.payerKey ?? books.find((b) => allBills(b.book).length)?.payerKey ?? "self";
      saved.value = mine.methods ?? [];
      // All caught up: ask whether there are dues to pay ahead (the caller's own only).
      const own = books.find((b) => b.payerKey === "self");
      if (!res.quickbooks_leads && !res.demo && payer.value === "self" && own && !allBills(own.book).length) {
        const offer = await $fetch<{ payAhead?: { offered?: number[] } }>("/api/org/money/quote", {
          method: "POST",
          body: { organizationId: orgId.value, chargeIds: [], aheadOffer: true, options: [{ method: "us_bank_account" }] },
        }).catch(() => null);
        if (sheetId.value !== sheet) return;
        aheadOnly.value = (offer?.payAhead?.offered?.length ?? 0) > 0;
      }
      data.value = res;
    } catch {
      if (sheetId.value === sheet) failed.value = true;
    }
  },
  { immediate: true },
);

function billKeyOf(book: ReturnType<typeof payerBooks>[number]["book"], chargeId: string): string | null {
  return allBills(book).find((b) => b.lines.some((l) => l.chargeId === String(chargeId)))?.key ?? null;
}

/** Ways to pay: the caller's own come with the bills; an owner's are read when picked. */
type WaysAnswer = { ways?: WaysToPay; notices?: MyNotice[] };
const theirs = ref<WaysAnswer | null>(null);
const mine = computed(() => data.value as (MyChargesResponse & WaysAnswer & { online?: boolean }) | null);
const shownWays = computed<WaysAnswer | null>(() => (payer.value === "self" ? mine.value : theirs.value));
async function readWays() {
  if (!mine.value?.ways || !orgId.value) return;
  const who = payer.value;
  const res = await $fetch<WaysAnswer>("/api/org/money/my-ways", { query: { orgId: orgId.value, ...(who === "self" ? {} : { payer: who }) } }).catch(() => null);
  if (!res || payer.value !== who) return;
  if (who === "self") data.value = { ...data.value!, ...res } as MyChargesResponse;
  else theirs.value = res;
}
watch(payer, () => {
  theirs.value = null;
  if (payer.value !== "self") void readWays();
});

const books = computed(() => (data.value ? payerBooks(data.value, today.value) : []));
const current = computed(() => books.value.find((b) => b.payerKey === payer.value) ?? books.value[0]);
const book = computed(() => current.value?.book ?? null);
const payers = computed(() => books.value.filter((b) => allBills(b.book).length));
const bills = computed(() => (book.value ? allBills(book.value) : []));
const payableBills = computed(() => bills.value.filter((b) => b.chargeIds.length && b.state !== "covered"));
const focusKey = computed(() => (book.value && props.focusChargeId ? billKeyOf(book.value, props.focusChargeId) : null));
// The focused bill ticked only if it can be paid; otherwise the usual ticks.
const focusBillKey = computed(() => (payableBills.value.some((b) => b.key === focusKey.value) ? focusKey.value : null));

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
const dueCents = computed(() => (book.value ? tickedOwesCents(book.value, book.value.defaultTicked) : 0));
const covered = computed(() => bills.value.length > 0 && bills.value.every((b) => b.state === "covered"));
const dueWords = computed(() => {
  if (!book.value) return "";
  if (covered.value) return "Covered by your credit";
  const n = book.value.defaultTicked.length;
  return n && dueCents.value > 0 ? `${n} ${n === 1 ? "bill" : "bills"} · ${money(dueCents.value)} due` : "";
});
const description = computed(() => [orgName.value, dueWords.value].filter(Boolean).join(" · ") || undefined);

/** Where this payer can ask for a payment plan (none while owners may not ask, or QuickBooks leads). */
const offers = computed(() => planOffers(data.value, books.value, today.value).filter((o) => o.payerKey === payer.value));
const planKeys = computed(() => (payOff.value && book.value ? (planBillKeys([current.value!], payOff.value)?.keys ?? null) : null));
/** A plan with payments still to come, offered to pay off all at once. */
const payable = computed(() => bills.value.find((b) => b.planId && b.chargeIds.length)?.planId ?? null);
/** A payment is going through: nothing here may redraw the form under it. */
const paying = computed(() => foot.value?.paying === true);
function payOffPlan() {
  if (paying.value) return;
  payOff.value = payable.value;
  foot.value = null;
  sheetId.value = crypto.randomUUID();
}
function askForPlan(offer: PlanOfferPlace) {
  if (paying.value) return;
  asking.value = { ...offer, demo: data.value?.demo === true };
  emit("close");
}

function choosePayer(key: string) {
  if (key === payer.value || paying.value) return;
  payer.value = key;
  payOff.value = null;
  foot.value = null;
  sheetId.value = crypto.randomUUID();
}
function onPaid() {
  paid.value = true;
}

// Where Stripe sends the browser back to when a method needs a redirect: an
// absolute address on this community's own Payments page.
const route = useRoute();
const { activeHoa } = useActiveHoa();
const returnUrl = computed(() => {
  const slug = (route.params.slug as string | undefined) ?? (activeHoa.value as { slug?: string } | null)?.slug;
  const path = slug ? `/${slug}/payments` : "/payments";
  return `${import.meta.client ? window.location.origin : ""}${path}?payment_success=true`;
});
</script>

<template>
  <!-- No record behind the sheet: ticking and typing lose nothing worth asking about. -->
  <AppBottomSheet :open="open" title="Pay" :description="description" :confirm-discard="false" @update:open="(v: boolean) => !v && !paying && emit('close')">
    <div data-testid="home-pay-sheet">
      <PaymentTestModeBand :org-id="orgId" class="mb-3" />

      <div v-if="failed" class="space-y-3" data-testid="pay-sheet-failed">
        <p class="text-sm t-text-muted">Your bills could not be loaded. Close and try again.</p>
        <AppButton type="button" variant="outline" class="w-full" @click="emit('close')">Close</AppButton>
      </div>
      <div v-else-if="!data || !book" class="space-y-2" aria-busy="true">
        <div v-for="i in 3" :key="i" class="river-skeleton h-12 w-full rounded-lg" />
      </div>
      <AppEmptyState v-else-if="!bills.length && !aheadOnly" icon="lucide:circle-check" title="You're all caught up">
        <template #actions><AppButton type="button" @click="emit('close')">Done</AppButton></template>
      </AppEmptyState>
      <!-- QuickBooks leads: nothing is paid online (spec-quickbooks.md Decided 3, 12). -->
      <p v-else-if="data.quickbooks_leads || (bills.length > 0 && bills.every((b) => b.state === 'not_online'))" class="text-sm t-text-muted" data-testid="pay-sheet-not-online">
        Your community takes payments through QuickBooks. Pay as your QuickBooks invoice says; your balance here updates after it syncs.
      </p>
      <p v-else-if="covered && !paid" class="text-sm t-text-muted" data-testid="pay-sheet-credit-covers">
        Your credit covers what you owe. It is applied at the next billing run; nothing to pay.
      </p>
      <p v-else-if="!payableBills.length && !paid && !aheadOnly" class="text-sm t-text-muted" data-testid="pay-sheet-on-its-way">
        On its way: your bank payment is clearing. It usually takes a few business days.
      </p>
      <p v-else-if="mine?.online === false" class="text-sm t-text-muted" data-testid="pay-sheet-online-off">
        Your community doesn't take payments online.<template v-if="!shownWays?.ways || shownWays.ways.empty"> Contact the association to pay.</template>
      </p>
      <p v-else-if="data.demo" class="text-sm t-text-secondary" data-testid="pay-sheet-demo">
        Payments are disabled in the demo. In your community, this is where you pay {{ money(dueCents) }} by bank account or card.
      </p>
      <template v-else>
        <div v-if="payers.length > 1 && !paid" class="mb-4 space-y-2" data-testid="pay-payer">
          <p id="pay-payer" class="type-micro t-text-muted px-1">Paying for</p>
          <AppGroupedList role="radiogroup" aria-labelledby="pay-payer">
            <!-- allow-raw-button: a whole payer row as one 44px radio -->
            <button
              v-for="p in payers"
              :key="p.payerKey"
              type="button"
              role="radio"
              :aria-checked="payer === p.payerKey"
              class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
              @click="choosePayer(p.payerKey)"
            >
              <Icon :name="payer === p.payerKey ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="payer === p.payerKey ? 't-text-accent' : 't-text-muted'" />
              <span class="type-card">{{ p.name ?? "You" }}</span>
            </button>
          </AppGroupedList>
        </div>
        <PaymentMethods
          :key="`${sheetId}-${payer}`"
          :email="user?.email || ''"
          :organization-id="String(orgId)"
          :member-id="payer === 'self' ? null : payer"
          :return-url="returnUrl"
          :book="book"
          :order="data.apply_order ?? 'due_date_then_type'"
          :focus-bill-key="focusBillKey"
          :focus-bill-keys="planKeys"
          :today="today"
          :sheet-id="sheetId"
          :saved="saved"
          @foot="(f: PayFoot | null) => (foot = f)"
          @success="onPaid"
          @booked="emit('paid')"
          @done="emit('close')"
          @leave="emit('close')"
        />
      </template>

      <PaymentMyWays
        v-if="data && !failed && !paid && orgId && shownWays?.ways"
        class="mt-4"
        :org-id="orgId"
        :ways="shownWays.ways"
        :notices="shownWays.notices"
        :payer="payer === 'self' ? null : payer"
        :demo="data.demo"
        @changed="readWays"
      />

      <div v-if="data && !failed && !paid && (offers.length || (payable && !payOff && !data.demo))" class="mt-4 flex flex-col items-start gap-1" data-testid="pay-sheet-plan">
        <AppButton v-if="payable && !payOff && !data.demo" type="button" variant="link" class="h-auto min-h-11 whitespace-normal p-0 text-left" data-testid="pay-sheet-pay-off" @click="payOffPlan">
          Pay off the plan
        </AppButton>
        <AppButton
          v-for="o in offers"
          :key="o.unitId"
          type="button"
          variant="link"
          class="h-auto min-h-11 whitespace-normal p-0 text-left"
          data-testid="pay-sheet-ask-plan"
          @click="askForPlan(o)"
        >
          Can't pay it all? Ask for a payment plan<template v-if="offers.length > 1 && o.unitLabel"> for {{ o.unitLabel }}</template>
        </AppButton>
      </div>
    </div>

    <template v-if="open && !failed && !paid && (!data || foot)" #footer>
      <AppButton type="submit" form="payment-form" class="h-11 w-full" :saving="paying" saving-label="Processing Payment…" :disabled="!foot || foot.disabled" data-testid="pay-button">
        <Icon name="heroicons:lock-closed" class="mr-2 h-4 w-4" />
        {{ foot?.label ?? "Pay" }}
      </AppButton>
    </template>
  </AppBottomSheet>

  <PaymentPlanAskSheet
    v-if="asking"
    :open="true"
    :org-id="orgId"
    :unit-id="asking.unitId"
    :member-id="asking.memberId"
    :own-home="!asking.memberId"
    :demo="asking.demo"
    @asked="emit('asked')"
    @withdrawn="emit('asked')"
    @update:open="(v: boolean) => !v && (asking = null)"
  />
</template>
