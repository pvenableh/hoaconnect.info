<script setup lang="ts">
import { navEntry } from "#core/shared/nav/registry";
import type { HoaMember, HoaOrganization, PaymentRequest, PaymentSchedule } from "#core/types/directus";
import { isCountedExpense } from "#core/shared/expenses/expense-writes";
import { toast } from "vue-sonner";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import type { ChargeRow } from "#core/app/composables/useMoneyReads";
import type { ChargeSheetMode } from "#core/app/composables/useChargesResource";

// nav-gate: admins, and every board seat (money:read).
// New charges, recurring charges and Mark paid are admin-only on the server,
// so `canWrite` hides them. Nobody cancels a charge directly: Ask to waive
// (money:enter: admins and every board seat) sends it to the board for
// approval, like spending (docs/spec-money-approvals.md). Corrections
// (docs/spec-charge-corrections.md): Edit and Withdraw are an admin's
// (`canCorrect`); Ask to Waive part of it, and Move, go to the board.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
const { isAdminOfCurrentDomain: canWrite } = useCurrentDomainAccess();

const { selectedOrgId } = await useSelectedOrg();
// Reads come from the server (admin or money:read); writes stay admin-only.
const { update: updateSchedule } = useDirectusItems<PaymentSchedule>("payment_schedules");
const money = useMoneyReads();
const { list: listMembers } = useDirectusItems<HoaMember>("hoa_members");
const { get: getOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");
const { list: listExpenses } = useExpenses();
const { buildOrgPath } = useOrgNavigation();

const tab = ref<"overview" | "charges" | "recurring" | "reports">("overview");
const TABS = [
  { value: "overview", label: "Overview" },
  { value: "charges", label: "Charges" },
  { value: "recurring", label: "Recurring" },
  { value: "reports", label: "Reports" },
];

// --- Data ---------------------------------------------------------------
// Charges are a resource (docs/spec-resource-scaffold.md): the index below and
// the charge panel share these rows, read through /api/org/money/charges.
const { resource: charges, markPaid, markingId, withdraw, waivingId, canEnter, canCorrect } = useChargesResource(selectedOrgId);
// One correction sheet (Edit, Ask to Waive, Move), opened from a row's menu.
const sheet = ref<{ open: boolean; mode: ChargeSheetMode; charge: ChargeRow | null }>({ open: false, mode: "edit", charge: null });
const openSheet = (mode: ChargeSheetMode, charge: ChargeRow) => (sheet.value = { open: true, mode, charge });
const requests = computed(() => charges.rows);

const { data: scheduleRead, refresh: refreshSchedules } = await useAsyncData(
  `admin-schedules-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { schedules: [] as PaymentSchedule[], quickbooksLeads: false };
    return money.readSchedules(selectedOrgId.value, { limit: 200 });
  },
  { watch: [selectedOrgId], server: false }
);
const schedules = computed(() => scheduleRead.value?.schedules ?? []);
// While QuickBooks leads (docs/spec-quickbooks.md Decided 6) charges and
// recurring charges are made there: no schedule editing here, and the
// billing worker generates nothing for this community meanwhile.
const quickbooksLeads = computed(() => scheduleRead.value?.quickbooksLeads === true);

const { data: members } = await useAsyncData(
  `admin-payments-members-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return [];
    const rows = await listMembers({
      fields: ["id", "first_name", "last_name", "email"],
      filter: { organization: { _eq: selectedOrgId.value }, status: { _in: ["active", "inactive"] } },
      sort: ["first_name", "last_name"],
      limit: 500,
    });
    return (rows || []) as HoaMember[];
  },
  { watch: [selectedOrgId], server: false }
);

const { data: allExpenses } = await useAsyncData(
  `admin-payments-expenses-${selectedOrgId.value}`,
  () => listExpenses(selectedOrgId.value || undefined),
  { watch: [selectedOrgId], server: false }
);
// What went out or is committed, as the Expenses page totals it: a draft, a
// rejection or a void is not money spent.
const expenses = computed(() => (allExpenses.value || []).filter(isCountedExpense));

// Reports read the funds: opening balances, allocations (income), transfers
// and each expense's fund. One route, books view (admin or a board seat).
const { data: fundData } = await useAsyncData(
  `admin-payments-fund-report-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return null;
    return await $fetch<any>("/api/org/funds/report", { query: { orgId: selectedOrgId.value } }).catch(() => null);
  },
  { watch: [selectedOrgId], server: false }
);
// The community's name for the PDF title.
const { data: orgBalance } = await useAsyncData(
  `admin-payments-org-name-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return null;
    return (await getOrganization(selectedOrgId.value, { fields: ["id", "name"] })) as HoaOrganization;
  },
  { watch: [selectedOrgId], server: false }
);

const memberName = chargeMemberName;

// --- Stats --------------------------------------------------------------
const totalOutstanding = computed(() =>
  requests.value
    .filter((r) => isOpenCharge(r))
    .reduce((s, r) => s + (r.amount_remaining ?? r.amount ?? 0), 0)
);
const totalCollected = computed(() =>
  requests.value.reduce((s, r) => s + (r.amount_paid ?? 0), 0)
);

// --- Financials overview ------------------------------------------------
const totalExpenses = computed(() =>
  (expenses.value || []).reduce((s, e) => s + (e.amount || 0), 0)
);
// Until the first charges arrive the totals are unknown, not zero: a phone on a
// slow connection read "Outstanding $0.00" for a second, then $5,760. A later
// refresh keeps the figures it has rather than blanking them.
const firstLoad = computed(() => charges.pending && !requests.value.length);
const net = computed(() => totalCollected.value - totalExpenses.value);
const netWords = computed(() => (net.value > 0 ? "more in than out" : net.value < 0 ? "more out than in" : "between in and out"));
// Bar widths relative to the larger of income/expenses.
const maxFlow = computed(() => Math.max(totalCollected.value, totalExpenses.value, 1));
const incomePct = computed(() => (totalCollected.value / maxFlow.value) * 100);
const expensePct = computed(() => (totalExpenses.value / maxFlow.value) * 100);

// Recent activity: most recent paid charges + expenses, merged by date. Keyed
// by the record, not by what it says: two owners paying the same dues at the
// same moment are two rows, and a shared key left one drawn twice on a phone.
// An expense's date is the day it was entered for, not a moment (calendarDayOf).
const recentActivity = computed(() => {
  const income = requests.value
    .filter((r) => r.status === "paid" && r.paid_at)
    .map((r) => ({ id: `in-${r.id}`, kind: "in" as const, label: r.title, member: memberName(r.member), amount: r.amount_paid ?? r.amount ?? 0, date: r.paid_at as string }));
  const out = (expenses.value || [])
    .map((e) => ({ id: `out-${e.id}`, kind: "out" as const, label: e.title, member: e.vendor || "—", amount: e.amount || 0, date: (calendarDayOf(e.expense_date) || e.date_created) as string }));
  return [...income, ...out]
    .filter((x) => x.date)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 8);
});

// --- New charge ---------------------------------------------------------
const showNew = ref(false);
const openNew = () => {
  if (!canWrite.value) return;
  showNew.value = true;
};
// "+ New → New Charge" and Spotlight land here with ?new=charge.
useCreateIntent("charge", openNew);

const onSaved = async (kind: "charge" | "schedule") => {
  showNew.value = false;
  if (kind === "schedule") {
    await refreshSchedules();
    tab.value = "recurring";
  } else {
    await charges.refresh();
  }
};

// --- Row actions --------------------------------------------------------
const setScheduleStatus = async (s: PaymentSchedule, status: PaymentSchedule["status"]) => {
  if (quickbooksLeads.value) return;
  try {
    await updateSchedule(s.id, { status } as Partial<PaymentSchedule>);
    await refreshSchedules();
  } catch (e: any) {
    toast.error(e?.message || "Failed to update schedule");
  }
};

// --- Formatting ---------------------------------------------------------
const currency = chargeCurrency;
// A due date is a calendar day, not a moment: shown as written, never a day
// early west of UTC (core/shared/calendar-day.ts). Timestamps stay local.
const fdate = (d?: string | null) => formatCalendarDay(d);

// Columns. The identity column (who, or what happened) stays on the phone; the
// rest is context and folds away, so a charge is still readable one-handed.
// One line of activity, two lines tall: what (with its in/out mark) and the
// signed amount, then who and when. As a labelled card per cell it put the mark
// on a line of its own and pushed the amount off a phone's right edge.
const activityColumns = [
  { key: "label", label: "Activity" },
  { key: "member", label: "From or to" },
  { key: "date", label: "Date", class: "whitespace-nowrap" },
  { key: "amount", label: "Amount", align: "right" as const, class: "tabular-nums" },
];
const activityStack = { primary: "label", end: "amount", meta: ["member", "date"], bare: ["member", "date"] };

/** "Unit 4B" when the charge names its home, so two charges with one title read apart. */
const unitOf = (r: any): string => {
  const n = typeof r?.unit === "object" ? r.unit?.unit_number : null;
  return n ? `Unit ${n}` : "";
};

const chargeColumns = [
  { key: "member", label: "Member", sortable: true, value: (r: PaymentRequest) => memberName(r.member) },
  { key: "title", label: "Charge", sortable: true },
  { key: "due_date", label: "Due", sortable: true, hideOnMobile: true },
  { key: "amount", label: "Amount", align: "right" as const, sortable: true, class: "tabular-nums" },
  { key: "status", label: "Status", sortable: true },
  { key: "actions", label: "Actions", align: "right" as const },
];

// On a phone a charge is two lines (what and its status, then who, how much,
// when and its actions) instead of a labelled card of five: 159 px a charge at
// 375. The desktop table keeps its columns.
const { isCompact: phone } = useWidthClass();
const chargeStack = computed(() =>
  phone.value
    ? { primary: "title", end: "status", meta: ["member", "amount", "due_date", "actions"], bare: ["member", "amount", "due_date", "actions"] }
    : undefined,
);

// A schedule bills one member, or homes by its audience: the demo's dues read
// "—" in the Member column when they bill every home.
const scheduleWho = (r: any) => {
  if (r.member) return memberName(r.member);
  const units = r.audience?.units;
  if (Array.isArray(units)) return units.length === 1 ? "1 home" : `${units.length} homes`;
  return "Every home";
};
const scheduleColumns = [
  { key: "member", label: "Member", sortable: true, value: scheduleWho },
  { key: "title", label: "Title", sortable: true },
  { key: "frequency", label: "Frequency", hideOnMobile: true },
  { key: "next_due", label: "Next", sortable: true, hideOnMobile: true },
  { key: "amount", label: "Amount", align: "right" as const, sortable: true, class: "tabular-nums" },
  { key: "status", label: "Status", hideOnMobile: true },
  { key: "actions", label: "Actions", align: "right" as const },
];
// On a phone the card hid a schedule's status, so a paused one read as live.
const scheduleStack = computed(() =>
  phone.value
    ? { primary: "title", end: "status", meta: ["member", "amount", "frequency", "next_due", "actions"], bare: ["member", "amount", "frequency", "next_due", "actions"] }
    : undefined,
);

// Summary chart on the Charges tab: one bar per status filter. Tapping a bar
// filters the table to that status; tapping it again, or Clear filter, lifts it.
const statusBars = computed(() => [
  { label: "Outstanding", status: "outstanding", amount: totalOutstanding.value },
  { label: "Paid", status: "paid", amount: totalCollected.value },
]);
const statusSeries = [{ key: "amount", label: "Amount" }];

const TYPE_FILTERS = [
  { value: "all", label: "All types" },
  { value: "monthly_dues", label: "Monthly Dues" },
  { value: "assessment", label: "Assessment" },
  { value: "late_fee", label: "Late Fee" },
  { value: "other", label: "Other" },
];
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader :eyebrow="navEntry('payments')?.label" title="Payments">
        <!-- For whoever charges: a board member reading the books takes no card payment here. -->
        <template v-if="canWrite" #meta>
          <PaymentStripeModeBadge />
        </template>
        <template #actions>
          <AppHeaderMore
            :items="[{ label: 'Manage expenses', icon: 'lucide:receipt', to: buildOrgPath('/admin/expenses') }]"
          />
          <AppButton v-if="canWrite" class="rounded-full" @click="openNew">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            New charge
          </AppButton>
        </template>
      </AppPageHeader>

      <!-- Stats -->
      <AppStatBand class="grid grid-cols-2 gap-4">
        <div class="ios-card p-5">
          <p class="text-xs uppercase tracking-wide t-text-muted">Outstanding</p>
          <div v-if="firstLoad" class="river-skeleton h-8 w-28 mt-1" />
          <p v-else class="text-2xl font-semibold tabular-nums t-text mt-1">
            <AppCountUp :value="totalOutstanding" :decimals="2" prefix="$" />
          </p>
        </div>
        <div class="ios-card p-5">
          <p class="text-xs uppercase tracking-wide t-text-muted">Collected</p>
          <!-- Status colour from the theme, not a raw palette class, so it
               follows light/dark like every other positive figure. -->
          <div v-if="firstLoad" class="river-skeleton h-8 w-28 mt-1" />
          <p v-else class="text-2xl font-semibold tabular-nums mt-1" style="color: var(--success)">
            <AppCountUp :value="totalCollected" :decimals="2" prefix="$" />
          </p>
        </div>
      </AppStatBand>

      <!--
        The two totals above say HOW MUCH. These say whether that is a healthy
        number: cash in against cash out over the year, and — the one a
        treasurer is actually asked — how long the outstanding money has been
        outstanding. $4,200 not yet due and $4,200 ninety days late read
        identically as a total and are completely different communities.
      -->
      <AdminMoneyGlance
        :charges="(requests as any[])"
        :expenses="(expenses as any[]) || []"
        :loading="charges.pending"
        :phone-stats="false"
      />

      <!-- Views -->
      <div class="flex flex-wrap items-center gap-2">
        <AppSegmentedControl v-model="tab" :items="TABS" label="Finances views" />
        <!-- A phone has Manage expenses under the header's More; this row stays for the tabs. -->
        <NuxtLink :to="buildOrgPath('/admin/expenses')" class="ml-auto hidden sm:block">
          <AppButton variant="outline" class="rounded-full">
            <Icon name="lucide:receipt" class="w-4 h-4 mr-1.5" /> Manage expenses
          </AppButton>
        </NuxtLink>
      </div>

      <!-- Overview tab -->
      <template v-if="tab === 'overview'">
        <AppPhoneFold label="Income vs expenses">
        <div class="ios-card p-6 space-y-5">
          <div class="flex items-baseline justify-between">
            <h2 class="font-semibold t-text">Income vs expenses</h2>
            <span class="text-sm t-text-muted">all time</span>
          </div>

          <div v-if="firstLoad" class="river-skeleton h-28 w-full" />
          <template v-else>
          <!-- The card leads with what the Collected tile can't say: the
               difference. The bars below are its working, not a second total. -->
          <p class="tabular-nums t-text-muted" data-testid="money-net">
            <span class="text-xl font-bold" :class="net >= 0 ? 'text-emerald-600' : 'text-red-600'">{{ currency(Math.abs(net)) }}</span> {{ netWords }}
          </p>
          <div class="space-y-3">
            <div>
              <div class="flex justify-between text-sm mb-1">
                <span class="t-text-muted">Income (collected)</span>
                <span class="font-medium tabular-nums text-emerald-600">{{ currency(totalCollected) }}</span>
              </div>
              <div class="w-full bg-black/[0.05] dark:bg-white/[0.06] rounded-full h-2.5">
                <div class="bg-emerald-500 h-2.5 rounded-full transition-all" :style="{ width: `${incomePct}%` }" />
              </div>
            </div>
            <div>
              <div class="flex justify-between text-sm mb-1">
                <span class="t-text-muted">Expenses</span>
                <span class="font-medium tabular-nums text-red-600">{{ currency(totalExpenses) }}</span>
              </div>
              <div class="w-full bg-black/[0.05] dark:bg-white/[0.06] rounded-full h-2.5">
                <div class="bg-red-500 h-2.5 rounded-full transition-all" :style="{ width: `${expensePct}%` }" />
              </div>
            </div>
          </div>

          </template>
        </div>
        </AppPhoneFold>

        <div class="ios-card overflow-hidden">
          <div class="px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08]">
            <h3 class="font-semibold t-text">Recent activity</h3>
          </div>
          <AppDataTable
            class="px-2 pb-2"
            :columns="activityColumns"
            :rows="recentActivity"
            :stack="activityStack"
            :loading="firstLoad"
            empty-title="No activity yet"
            empty-description="Money in and out will appear here as it happens."
            empty-icon="lucide:arrow-left-right"
          >
            <template #cell-label="{ row }">
              <span class="inline-flex items-start gap-2">
                <span
                  class="mt-0.5 inline-flex shrink-0 items-center justify-center w-5 h-5 rounded-full"
                  :class="row.kind === 'in' ? 'bg-success/15 text-success' : 'bg-destructive/15 text-destructive'"
                  role="img"
                  :aria-label="row.kind === 'in' ? 'Money in' : 'Money out'"
                >
                  <Icon :name="row.kind === 'in' ? 'lucide:arrow-down-left' : 'lucide:arrow-up-right'" class="w-3 h-3" />
                </span>
                <span class="t-text">{{ row.label }}</span>
              </span>
            </template>
            <template #cell-date="{ value }">
              <span class="t-text-muted">{{ fdate(value as string) }}</span>
            </template>
            <template #cell-amount="{ row }">
              <span class="font-medium" :class="row.kind === 'in' ? 'text-success' : 'text-destructive'">
                {{ row.kind === 'in' ? '+' : '−' }}{{ currency(row.amount) }}
              </span>
            </template>
          </AppDataTable>
        </div>
      </template>

      <!-- Charges tab: the resource index (plan §2.3). -->
      <AppResourceIndex
        v-else-if="tab === 'charges'"
        :resource="charges"
        :columns="chargeColumns"
        :stack="chargeStack"
        :noun="{ one: 'charge', other: 'charges' }"
        :can-create="canWrite"
        create-label="New charge"
        search-placeholder="Search member or charge"
        empty-title="No charges yet"
        empty-description="Create a charge to bill a member for dues, an assessment, or a fee."
        empty-icon="lucide:receipt"
        @create="openNew"
      >
        <template #summary="{ activeStatus, setStatus, clear, isFiltered }">
          <!-- Not on a phone: there it repeated the Outstanding and Collected
               figures directly above it and pushed the first charge off screen.
               Filters still filters by status. -->
          <div class="ios-card p-4 flex-1 min-w-[16rem] hidden sm:block">
            <AppChartBars
              :data="statusBars"
              :series="statusSeries"
              :height="140"
              :format="currency"
              hide-legend
              @select="(r: any) => (activeStatus === r.status ? clear() : setStatus(r.status))"
            />
          </div>
          <AppButton v-if="isFiltered" variant="outline" size="sm" class="rounded-full" @click="clear()">
            Clear filter
          </AppButton>
        </template>
        <template #filters>
          <Select v-model="charges.filters.type">
            <AppSelectTrigger class="w-40 rounded-full" aria-label="Charge type">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="opt in TYPE_FILTERS" :key="opt.value" :value="opt.value">{{ opt.label }}</SelectItem>
            </AppSelectContent>
          </Select>
        </template>
        <template #cell-member="{ value, row }">
          <span class="t-text">{{ value }}</span>
          <span v-if="unitOf(row)" class="t-text-muted text-xs ml-2">{{ unitOf(row) }}</span>
        </template>
        <template #cell-title="{ row }">
          <span class="t-text">{{ row.title }}</span>
          <span v-if="chargeTypeTag(row)" class="t-text-muted text-xs ml-2">{{ chargeTypeTag(row) }}</span>
        </template>
        <template #cell-due_date="{ value }">
          <span class="t-text-muted">{{ fdate(value as string) }}</span>
        </template>
        <template #cell-amount="{ value }">
          <span class="font-medium t-text">{{ currency(value as number) }}</span>
        </template>
        <template #cell-status="{ row }">
          <span class="inline-flex px-2 py-0.5 rounded-full text-xs font-medium" :class="chargeStatusClass(row)">
            {{ chargeStatusLabel(row) }}
          </span>
        </template>
        <template #cell-actions="{ row }">
          <!-- A control here must not also open the row. -->
          <div class="flex items-center justify-end gap-2" @click.stop @keydown.stop>
            <span v-if="pendingLabel(row)" class="text-xs t-text-muted px-2">{{ pendingLabel(row) }}</span>
            <AppButton
              v-if="canWrite && isOpenCharge(row)"
              variant="outline"
              size="icon-sm"
              :disabled="markingId === row.id"
              aria-label="Mark as paid"
              title="Mark as paid"
              @click="markPaid(row)"
            >
              <Icon v-if="markingId === row.id" name="lucide:loader-2" class="animate-spin" />
              <Icon v-else name="lucide:check" />
            </AppButton>
            <DropdownMenu v-if="hasChargeMenu(row, canEnter, canCorrect)">
              <DropdownMenuTrigger as-child>
                <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                  <Icon name="lucide:more-horizontal" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem v-if="canEditCharge(row, canCorrect)" @click="openSheet('edit', row)">
                  <Icon name="lucide:pencil" class="w-4 h-4 mr-2" />
                  Edit Charge
                </DropdownMenuItem>
                <DropdownMenuItem v-if="canAskToWaive(row, canEnter)" :disabled="waivingId === row.id" @click="openSheet('waive', row)">
                  <Icon name="lucide:hand-coins" class="w-4 h-4 mr-2" />
                  Ask to Waive
                </DropdownMenuItem>
                <DropdownMenuItem v-if="canMoveCharge(row, canEnter)" :disabled="waivingId === row.id" @click="openSheet('move', row)">
                  <Icon name="lucide:arrow-right-left" class="w-4 h-4 mr-2" />
                  Move to Another Household
                </DropdownMenuItem>
                <DropdownMenuItem v-if="canWithdrawCharge(row, canCorrect)" :disabled="waivingId === row.id" class="text-destructive" @click="withdraw(row)">
                  <Icon name="lucide:undo-2" class="w-4 h-4 mr-2" />
                  Withdraw Charge
                </DropdownMenuItem>
              </AppDropdownMenuContent>
            </DropdownMenu>
            <span
              v-if="!pendingLabel(row) && !(canWrite && isOpenCharge(row)) && !hasChargeMenu(row, canEnter, canCorrect)"
              class="t-text-muted text-xs px-2"
            >—</span>
          </div>
        </template>
      </AppResourceIndex>

      <!-- Recurring tab -->
      <template v-else-if="tab === 'recurring'">
        <p v-if="quickbooksLeads" role="status" class="rounded-xl border p-3 text-sm t-text-muted" data-testid="schedules-quickbooks-leads">
          QuickBooks leads this community's invoices, so recurring charges are made and changed in QuickBooks. Nothing here bills while it does.
        </p>
        <div class="ios-card overflow-hidden px-2 pb-2">
          <AppDataTable
            :columns="scheduleColumns"
            :stack="scheduleStack"
            :rows="schedules || []"
            empty-title="No recurring charges"
            empty-description="Set a charge to repeat and it will bill on its own from here."
            empty-icon="lucide:repeat"
          >
            <template #cell-member="{ value }">
              <span class="t-text">{{ value }}</span>
            </template>
            <template #cell-title="{ value }">
              <span class="t-text">{{ value }}</span>
            </template>
            <template #cell-frequency="{ value }">
              <span class="t-text-muted capitalize">{{ value }}</span>
            </template>
            <template #cell-next_due="{ value }">
              <span class="t-text-muted">{{ fdate(value as string) }}</span>
            </template>
            <template #cell-amount="{ value }">
              <span class="font-medium t-text">{{ currency(value as number) }}</span>
            </template>
            <template #cell-status="{ value }">
              <span class="t-text-muted capitalize">{{ value }}</span>
            </template>
            <template #cell-actions="{ row }">
              <div v-if="canWrite && !quickbooksLeads" class="flex items-center justify-end gap-2">
                <AppButton
                  v-if="row.status === 'active'"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Pause"
                  title="Pause"
                  @click="setScheduleStatus(row, 'paused')"
                >
                  <Icon name="lucide:pause" />
                </AppButton>
                <AppButton
                  v-else-if="row.status === 'paused'"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Resume"
                  title="Resume"
                  @click="setScheduleStatus(row, 'active')"
                >
                  <Icon name="lucide:play" />
                </AppButton>
                <AppButton
                  v-if="row.status !== 'canceled'"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Cancel"
                  title="Cancel"
                  @click="setScheduleStatus(row, 'canceled')"
                >
                  <Icon name="lucide:x" />
                </AppButton>
              </div>
            </template>
          </AppDataTable>
        </div>
      </template>

      <!-- Reports tab -->
      <template v-else-if="tab === 'reports'">
        <PaymentFinancialsReport
          :requests="requests"
          :expenses="expenses || []"
          :members="members || []"
          :organization="orgBalance || null"
          :fund-data="fundData || null"
        />
      </template>
    </PageContainer>

    <PaymentChargeCorrectionSheet v-model:open="sheet.open" :mode="sheet.mode" :charge="sheet.charge" :org-id="selectedOrgId" />

    <AppBottomSheet v-if="canWrite" v-model:open="showNew" title="New charge" size="lg">
      <PaymentChargeForm :org-id="selectedOrgId" :members="members || []" :quickbooks-leads="quickbooksLeads" @saved="onSaved" @cancel="showNew = false" />
    </AppBottomSheet>
  </div>
</template>
