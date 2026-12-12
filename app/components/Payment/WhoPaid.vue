<!--
  PaymentWhoPaid — the phone's lead on admin Payments (docs/plan-ux-rollout.md
  W10.1, 2.9 "Money"): who has paid this period. One facts sentence ("31 of 40
  households paid · $3,465 outstanding"), then the households that still owe,
  the longest late first (household, what it owes, days late).

  A row opens the household: its open charges, Record a payment
  (`ReceivablesRecordPaymentSheet`, on that household) and Remind
  (`PaymentRemindSheet`). Select (or a long press) chooses several for
  `Remind Selected`, which opens the same sheet; its Send confirms with the
  household count. No money verb is on a swipe: these rows have no swipe.

  It reads nothing: the rows are the money summary's (`chargeRows`), which
  the page already loads, and it computes no money (core/shared/money/who-paid.ts).
-->
<script setup lang="ts">
import { formatCalendarDay } from "#core/shared/calendar-day";
import { useLongPress } from "#core/app/composables/useLongPress";
import { dollars, lateWords, paidSentence, whoPaid, type Household, type WhoPaidCharge } from "#core/shared/money/who-paid";
import type { SelectionAction } from "~/components/App/selection";

const props = defineProps<{
  orgId: string | null;
  /** GET /api/org/money/summary, or null while it loads. */
  summary: any | null;
  /** May send a reminder (an admin). */
  canRemind: boolean;
  /** May record a payment (an admin, a board seat, a manager with billing). */
  canRecord: boolean;
  communityName?: string | null;
  payLink?: string | null;
}>();
const emit = defineEmits<{ recorded: [] }>();

const { buildOrgPath } = useOrgNavigation();

const today = () => new Date().toLocaleDateString("en-CA");
const shortDay = (d: string) => formatCalendarDay(d, { month: "short", day: "numeric" });

const rows = computed<WhoPaidCharge[]>(() => (props.summary?.chargeRows ?? []) as WhoPaidCharge[]);
const state = computed(() =>
  props.summary
    ? whoPaid({
        chargeRows: rows.value,
        billedIds: props.summary.billed?.ids ?? [],
        outstandingIds: props.summary.outstanding?.ids ?? [],
        today: today(),
      })
    : null,
);
const unpaid = computed(() => state.value?.unpaid ?? []);
const facts = computed(() => {
  if (!props.summary) return "";
  const owed = `${dollars(props.summary.outstanding?.amount ?? 0)} outstanding`;
  const paid = state.value ? paidSentence(state.value) : null;
  return paid ? `${paid} · ${owed}` : owed;
});
const metaOf = (h: Household) => [h.unit, lateWords(h, today(), shortDay)].filter(Boolean).join(" · ");
const statusOf = (h: Household) => (h.daysLate > 0 ? "bad" : "warn");

// ── One household ─────────────────────────────────────────────────────────
const shownKey = ref<string | null>(null);
const sheetOpen = ref(false);
const shown = computed(() => unpaid.value.find((h) => h.key === shownKey.value) ?? null);
const shownCharges = computed(() => {
  const ids = new Set(shown.value?.chargeIds ?? []);
  return rows.value.filter((c) => ids.has(c.id));
});
function openHousehold(h: Household) {
  shownKey.value = h.key;
  sheetOpen.value = true;
}

// ── Remind and Record (each its own sheet, opened once the household sheet has closed) ──
const remindOpen = ref(false);
const remindFor = ref<Household[]>([]);
const recordOpen = ref(false);
const recordFor = ref<string | null>(null);
function remind(list: Household[]) {
  remindFor.value = list;
  sheetOpen.value = false;
  nextTick(() => (remindOpen.value = true));
}
function record(h: Household) {
  recordFor.value = h.memberId;
  sheetOpen.value = false;
  nextTick(() => (recordOpen.value = true));
}

// ── Selection: Remind Selected ────────────────────────────────────────────
const selecting = ref(false);
const selected = ref(new Set<string>());
const selectedRows = computed(() => unpaid.value.filter((h) => selected.value.has(h.key)));
const isSelected = (h: Household) => selected.value.has(h.key);
function toggle(h: Household) {
  const next = new Set(selected.value);
  if (next.has(h.key)) next.delete(h.key);
  else next.add(h.key);
  selected.value = next;
}
function enterSelection(h?: Household) {
  selecting.value = true;
  selected.value = new Set(h ? [h.key] : []);
}
function leaveSelection() {
  selecting.value = false;
  selected.value = new Set();
}
const noun = { one: "household", other: "households" };
// The bar's verb opens the Remind sheet: its Send is the confirm, with the count.
const bulkActions = computed<SelectionAction[]>(() =>
  props.canRemind
    ? [{ label: "Remind Selected", icon: "lucide:bell", testid: "remind-selected", run: () => selectedRows.value.length && remind(selectedRows.value) }]
    : [],
);
function onSent() {
  if (selecting.value) leaveSelection();
}
const press = useLongPress(
  (el) => {
    const h = unpaid.value.find((x) => x.key === el.getAttribute("data-household"));
    if (h) enterSelection(h);
  },
  { match: (t) => t.closest("[data-household]"), enabled: () => props.canRemind && !selecting.value },
);
function onRowTap(h: Household) {
  if (selecting.value) toggle(h);
  else openHousehold(h);
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="who-paid-title" data-testid="who-paid">
    <h2 id="who-paid-title" class="sr-only">Who has paid</h2>
    <div v-if="!summary" class="river-skeleton h-6 w-64" />
    <p v-else class="type-body t-text tabular-nums" data-testid="who-paid-facts">{{ facts }}</p>

    <div v-if="summary" class="flex items-center justify-between gap-2">
      <h3 class="type-section t-text">Unpaid <span class="t-text-muted tabular-nums">{{ unpaid.length }}</span></h3>
      <AppButton
        v-if="canRemind && unpaid.length && !selecting"
        variant="ghost"
        size="sm"
        data-testid="who-paid-select"
        @click="enterSelection()"
      >
        Select
      </AppButton>
    </div>

    <div
      v-if="summary"
      @pointerdown="press.onPointerdown"
      @pointermove="press.onPointermove"
      @pointerup="press.onPointerup"
      @pointercancel="press.onPointercancel"
      @click.capture="press.onClickCapture"
      @contextmenu="press.onContextmenu"
    >
      <AppGroupedList
        as="ul"
        aria-label="Households that owe"
        :empty="!unpaid.length"
        empty-title="Everyone is paid up"
        empty-description="Households that owe appear here, the longest late first."
        empty-icon="lucide:check-check"
        data-testid="who-paid-list"
      >
        <li v-for="h in unpaid" :key="h.key" :data-household="h.key">
          <AppGroupedRow
            button
            :title="h.name"
            :meta="metaOf(h)"
            :trailing="dollars(h.owed)"
            :status="statusOf(h)"
            :status-label="h.daysLate > 0 ? 'Late' : 'Not yet late'"
            :aria-pressed="selecting ? isSelected(h) : undefined"
            data-testid="who-paid-row"
            @click="onRowTap(h)"
          >
            <template v-if="selecting" #trailing>
              <span class="tabular-nums t-text-muted">{{ dollars(h.owed) }}</span>
              <Icon :name="isSelected(h) ? 'lucide:circle-check' : 'lucide:circle'" class="size-5 shrink-0" :class="isSelected(h) ? 't-text-accent' : 't-text-muted'" />
            </template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
      <div v-if="selecting" class="h-20" aria-hidden="true" />
    </div>

    <AppSelectionBar
      v-if="selecting"
      :count="selectedRows.length"
      :noun="noun"
      :actions="bulkActions"
      :more="
        selectedRows.length < unpaid.length
          ? [{ label: 'Select All', icon: 'lucide:list-checks', onSelect: () => (selected = new Set(unpaid.map((h) => h.key))) }]
          : [{ label: 'Deselect All', icon: 'lucide:list-x', onSelect: () => (selected = new Set()) }]
      "
      @done="leaveSelection"
    />

    <!-- One household: what it owes, and the two verbs. -->
    <AppBottomSheet v-model:open="sheetOpen" :title="shown?.name ?? 'Household'" :detents="['medium', 'large']" :confirm-discard="false">
      <div v-if="shown" class="space-y-4" data-testid="household-sheet">
        <p class="type-body t-text tabular-nums">
          Owes {{ dollars(shown.owed) }}<template v-if="metaOf(shown)"> · {{ metaOf(shown) }}</template>
        </p>
        <AppGroupedList as="ul" aria-label="Open charges">
          <li v-for="c in shownCharges" :key="c.id">
            <AppGroupedRow
              :title="c.title"
              :meta="c.due ? `Due ${shortDay(c.due)}` : undefined"
              :trailing="dollars(c.remaining ?? c.amount)"
              :to="buildOrgPath(`/admin/payments/charges/${c.id}`)"
            />
          </li>
        </AppGroupedList>
        <div class="flex flex-col gap-2">
          <AppButton v-if="canRecord && shown.memberId" class="w-full" data-testid="household-record" @click="record(shown)">
            <Icon name="lucide:banknote" class="w-4 h-4 mr-1.5" /> Record a Payment
          </AppButton>
          <AppButton v-if="canRemind" variant="outline" class="w-full" data-testid="household-remind" @click="remind([shown])">
            <Icon name="lucide:bell" class="w-4 h-4 mr-1.5" /> Remind
          </AppButton>
        </div>
      </div>
    </AppBottomSheet>

    <PaymentRemindSheet
      v-if="canRemind"
      v-model:open="remindOpen"
      :org-id="orgId"
      :households="remindFor"
      :community-name="communityName"
      :pay-link="payLink"
      @sent="onSent"
    />
    <ReceivablesRecordPaymentSheet
      v-if="canRecord && orgId"
      v-model:open="recordOpen"
      :org-id="orgId"
      :prefill="{ memberId: recordFor }"
      @recorded="emit('recorded')"
    />
  </section>
</template>
