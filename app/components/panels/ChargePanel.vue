<!--
  ChargePanel — one owner charge (?slide=charge:id, or the full page at
  /admin/payments/charges/:id). The detail moment of plan §2.3: a summary strip
  (status, amount due, the one next action top right), the facts, a timeline.

  Reads the row from the Charges resource (`reuse: true`), so over its index it
  makes no request, and a deep link loads through the same gated route
  (GET /api/org/money/charges, money:read). Mark Paid is an admin's, as on the
  index, but here it opens the Record payment sheet on this charge's remaining
  (docs/spec-receivables.md §6) so the method, reference and day received are
  entered with it; Ask to waive and Move are any money:enter holder's (admins, every
  board seat), Edit and Withdraw an admin's (docs/spec-charge-corrections.md),
  and a charge with a waiver or move awaiting approval says so instead. Nobody
  cancels a charge directly (docs/spec-money-approvals.md).
-->
<script setup lang="ts">
import type { FlipFromPayload } from "#core/app/composables/useFlipFromRow";
import type { ChargeSheetMode } from "#core/app/composables/useChargesResource";
import { formatCalendarDay } from "#core/shared/calendar-day";
import type { HeaderMoreItem, RecordVerb } from "~/components/App/header-types";
import { chargeRun } from "#core/shared/money/who-paid";

const props = defineProps<{
  id: string;
  mode?: string;
  flipFrom?: FlipFromPayload | null;
  /** The index path, when rendered as a full page. */
  page?: string | null;
}>();

defineEmits<{ (e: "close"): void }>();

const { selectedOrgId } = await useSelectedOrg();
const { isAdminOfCurrentDomain: canWrite } = useCurrentDomainAccess();
const { resource, markingId, withdraw, waivingId, canEnter, canCorrect } = useChargesResource(selectedOrgId, { reuse: true });
const sheet = ref<{ open: boolean; mode: ChargeSheetMode }>({ open: false, mode: "edit" });
const openSheet = (mode: ChargeSheetMode) => (sheet.value = { open: true, mode });
const recordOpen = ref(false);

const charge = computed(() => resource.find(props.id));
const open = computed(() => !!charge.value && isOpenCharge(charge.value));
// The record's one verb (W5.4): pinned above the tab bar on a phone record page.
const verb = computed<RecordVerb | null>(() =>
  charge.value && open.value && canWrite.value
    ? {
        label: "Mark Paid",
        icon: "lucide:check",
        busy: markingId.value === charge.value.id,
        testid: "charge-mark-paid",
        onSelect: () => (recordOpen.value = true),
      }
    : null,
);
// The corrections (Edit, Ask to Waive, Move, Withdraw) in the record's ⋯: the
// header's at the desk, beside the pinned verb on a phone (W10.2). Each opens
// its sheet (ChargeCorrectionSheet) or the withdraw prompt, which confirm.
const more = computed<HeaderMoreItem[]>(() => {
  const c = charge.value;
  if (!c || !open.value) return [];
  const busy = waivingId.value === c.id;
  const items: HeaderMoreItem[] = [];
  if (canEditCharge(c, canCorrect.value)) items.push({ label: "Edit Charge", icon: "lucide:pencil", testid: "charge-edit", onSelect: () => openSheet("edit") });
  if (!busy && canAskToWaive(c, canEnter.value)) items.push({ label: "Ask to Waive", icon: "lucide:hand-coins", testid: "charge-waive", onSelect: () => openSheet("waive") });
  if (!busy && canMoveCharge(c, canEnter.value)) items.push({ label: "Move to Another Household", icon: "lucide:arrow-right-left", testid: "charge-move", onSelect: () => openSheet("move") });
  if (!busy && canWithdrawCharge(c, canCorrect.value)) items.push({ label: "Withdraw Charge", icon: "lucide:undo-2", danger: true, testid: "charge-withdraw", onSelect: () => withdraw(c) });
  return items;
});

// Who paid and who has not, for the billing this charge is part of (the same
// title and due day), from the rows the Charges resource already holds.
const { buildOrgPath } = useOrgNavigation();
const run = computed(() => (charge.value ? chargeRun(resource.rows as any[], charge.value as any) : null));
const showAllPaid = ref(false);
const paidShown = computed(() => (showAllPaid.value ? run.value?.paid ?? [] : (run.value?.paid ?? []).slice(0, 3)));
const unitWord = (r: any) => (typeof r?.unit === "object" && r.unit?.unit_number ? `Unit ${r.unit.unit_number}` : undefined);

const recordPrefill = computed(() => {
  const m = charge.value?.member as { id?: string } | string | null | undefined;
  return { memberId: typeof m === "string" ? m : (m?.id ?? null), chargeId: props.id };
});

// A due date is a calendar day, shown as written; the timeline's timestamps stay local.
const fdate = (d?: string | null) => formatCalendarDay(d);

const facts = computed(() => {
  const c = charge.value;
  if (!c) return [];
  return [
    { label: "Member", value: chargeMemberName(c.member) },
    { label: "Type", value: CHARGE_TYPE_LABEL[c.request_type as string] ?? "—" },
    { label: "Amount", value: chargeCurrency(c.amount) },
    { label: "Paid", value: chargeCurrency(c.amount_paid) },
    { label: "Remaining", value: chargeCurrency(c.amount_remaining ?? c.amount) },
    { label: "Due", value: fdate(c.due_date) },
  ];
});

// What happened to this charge, oldest first. The route carries the dates it
// has; reminders and notices join this list when invoices do (Phase 5). The
// Ledger keeps every correction.
const timeline = computed(() => {
  const c = charge.value;
  if (!c) return [];
  const by = c.withdrawn_by_name ? ` by ${c.withdrawn_by_name}` : "";
  return [
    { key: "created", icon: "lucide:file-plus", label: "Charge created", date: c.date_created, note: null },
    { key: "paid", icon: "lucide:check", label: "Paid", date: c.paid_at, note: null },
    { key: "withdrawn", icon: "lucide:undo-2", label: `Withdrawn${by}`, date: c.withdrawn_at, note: c.withdrawn_reason ?? null },
  ].filter((e) => !!e.date);
});
</script>

<template>
  <AppSlideOverShell
    :title="charge?.title || 'Charge'"
    :subtitle="charge ? chargeMemberName(charge.member) : null"
    :page="page"
    :verb="verb"
    :more="more"
    @close="$emit('close')"
  >

    <div v-if="!charge && resource.pending" class="py-16 flex justify-center">
      <div class="spinner-ios" />
    </div>

    <AppEmptyState
      v-else-if="!charge"
      title="Charge not found"
      description="It may have been removed, or belong to another community."
      icon="lucide:receipt"
      size="sm"
    />

    <div v-else class="space-y-6">
      <!-- Summary strip: where it stands, and how much is still owed. -->
      <div class="charge-panel__summary">
        <div class="flex flex-col items-start gap-1">
          <span
            class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium"
            :class="chargeStatusClass(charge)"
          >
            {{ chargeStatusLabel(charge) }}
          </span>
          <span v-if="pendingLabel(charge)" class="type-meta t-text-muted">{{ pendingLabel(charge) }}</span>
        </div>
        <div class="text-right">
          <p class="type-meta t-text-muted">{{ open ? "Amount due" : "Amount" }}</p>
          <p class="text-2xl font-semibold tabular-nums t-text">
            {{ chargeCurrency(open ? (charge.amount_remaining ?? charge.amount) : charge.amount) }}
          </p>
        </div>
      </div>

      <section class="space-y-2">
        <h3 class="type-card">Details</h3>
        <AppGroupedList as="dl" data-testid="charge-facts">
          <AppGroupedField v-for="f in facts" :key="f.label" :label="f.label" :value="f.value" />
        </AppGroupedList>
      </section>

      <!-- Who has paid this billing, and who has not yet (W10.2). -->
      <section v-if="run" class="space-y-2" data-testid="charge-run">
        <h3 class="type-card">Who has paid</h3>
        <p class="type-meta t-text-muted tabular-nums" data-testid="charge-run-facts">
          {{ run.paid.length }} of {{ run.paid.length + run.unpaid.length }} households paid
        </p>
        <AppGroupedList v-if="run.unpaid.length" as="ul" aria-label="Not paid yet" data-testid="charge-run-unpaid">
          <li v-for="r in run.unpaid" :key="r.id">
            <AppGroupedRow
              :title="chargeMemberName(r.member)"
              :meta="unitWord(r)"
              :trailing="chargeCurrency(r.amount_remaining ?? r.amount)"
              :status="chargeStatusTone(r) === 'bad' ? 'bad' : 'warn'"
              :status-label="chargeStatusLabel(r)"
              :to="r.id === charge.id ? undefined : buildOrgPath(`/admin/payments/charges/${r.id}`)"
            />
          </li>
        </AppGroupedList>
        <AppGroupedList v-if="run.paid.length" as="ul" aria-label="Paid" data-testid="charge-run-paid">
          <li v-for="r in paidShown" :key="r.id">
            <AppGroupedRow :title="chargeMemberName(r.member)" :meta="unitWord(r)" trailing="Paid" status="ok" status-label="Paid" />
          </li>
        </AppGroupedList>
        <AppButton v-if="run.paid.length > 3 && !showAllPaid" variant="ghost" size="sm" data-testid="charge-run-all" @click="showAllPaid = true">
          Show all {{ run.paid.length }} paid
        </AppButton>
      </section>

      <section class="space-y-2">
        <h3 class="type-card">Timeline</h3>
        <ol class="charge-panel__timeline">
          <li v-for="e in timeline" :key="e.key" class="charge-panel__event">
            <span class="charge-panel__dot" aria-hidden="true">
              <Icon :name="e.icon" class="w-3.5 h-3.5" />
            </span>
            <span class="t-text">{{ e.label }}</span>
            <span class="type-meta t-text-muted ml-auto">{{ fdate(e.date) }}</span>
            <span v-if="e.note" class="type-meta t-text-muted w-full pl-8">“{{ e.note }}”</span>
          </li>
        </ol>
      </section>
    </div>
    <ReceivablesRecordPaymentSheet v-if="canWrite && selectedOrgId" v-model:open="recordOpen" :org-id="selectedOrgId" :prefill="recordPrefill" @recorded="resource.refresh()" />
    <PaymentChargeCorrectionSheet v-model:open="sheet.open" :mode="sheet.mode" :charge="charge ?? null" :org-id="selectedOrgId" />
  </AppSlideOverShell>
</template>

<style scoped>
.charge-panel__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.875rem 1rem;
  border-radius: 14px;
  background: color-mix(in srgb, var(--theme-bg-secondary) 70%, transparent);
}
.charge-panel__timeline {
  list-style: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.charge-panel__event {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem;
}
.charge-panel__dot {
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--theme-bg-secondary) 85%, transparent);
  color: var(--theme-text-secondary);
}
</style>
