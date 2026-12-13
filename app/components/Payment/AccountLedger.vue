<!--
  PaymentAccountLedger — the body of My account (docs/spec-payments-owner.md
  §5.2): one Filter button (Year, Unit, Fund, whose account), the lines by
  month newest first on a phone, a table at the desk, and the opening and
  closing balance. A charge opens its page; a payment opens its receipt. The
  page reads the account; this only says it.
-->
<script setup lang="ts">
import { groupByMonth } from "#core/shared/month-groups";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { ledgerRows, type LedgerRow, type MyAccount } from "#core/shared/money/my-account";
import { balanceWords } from "#core/shared/money/owner-balance";

export interface AccountFilters {
  year: number;
  unitId: string;
  fundId: string;
  payer: string;
}

const props = defineProps<{
  account: MyAccount | null;
  loading?: boolean;
  failed?: boolean;
  filters: AccountFilters;
  /** The year a filter is not said for. */
  currentYear: number;
  chargePath: (id: string) => string;
  receiptHref: (transactionId: string) => string;
  /** The past year whose statement is ready, and where it is. */
  yearEnd?: { year: number; href: string } | null;
}>();
const emit = defineEmits<{ "update:filters": [value: AccountFilters]; retry: [] }>();

const NuxtLink = resolveComponent("NuxtLink");
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const day = (d: string) => formatCalendarDay(d, { month: "short", day: "numeric" });

// --- Filters ------------------------------------------------------------
const ALL = "all";
const set = (patch: Partial<AccountFilters>) => emit("update:filters", { ...props.filters, ...patch });
const years = computed(() => [...new Set([props.currentYear, props.filters.year, ...(props.account?.years ?? [])])].sort((a, b) => b - a));
const units = computed(() => props.account?.units ?? []);
const funds = computed(() => props.account?.funds ?? []);
const payers = computed(() => props.account?.payers ?? []);
const chips = computed(() => {
  const f = props.filters;
  return [
    ...(f.payer ? [{ key: "payer", label: payers.value.find((p) => p.id === f.payer)?.label ?? "Owner" }] : []),
    ...(f.year !== props.currentYear ? [{ key: "year", label: String(f.year) }] : []),
    ...(f.unitId ? [{ key: "unit", label: units.value.find((u) => u.id === f.unitId)?.label ?? "Unit" }] : []),
    ...(f.fundId ? [{ key: "fund", label: funds.value.find((x) => x.id === f.fundId)?.name ?? "Fund" }] : []),
  ];
});
function remove(key: string) {
  if (key === "payer") set({ payer: "", unitId: "", fundId: "" });
  else if (key === "year") set({ year: props.currentYear });
  else if (key === "unit") set({ unitId: "" });
  else set({ fundId: "" });
}
const clear = () => emit("update:filters", { year: props.currentYear, unitId: "", fundId: "", payer: "" });
const yearChoice = computed({ get: () => String(props.filters.year), set: (v: string) => set({ year: Number(v) }) });
const unitChoice = computed({ get: () => props.filters.unitId || ALL, set: (v: string) => set({ unitId: v === ALL ? "" : v }) });
const fundChoice = computed({ get: () => props.filters.fundId || ALL, set: (v: string) => set({ fundId: v === ALL ? "" : v }) });
// Another account has other units and funds.
const payerChoice = computed({ get: () => props.filters.payer || ALL, set: (v: string) => set({ payer: v === ALL ? "" : v, unitId: "", fundId: "" }) });

// --- Rows ---------------------------------------------------------------
type Row = LedgerRow & { seq: number };
/** Newest first, as it is read; `seq` keeps a day's order when the table sorts by date. */
const rows = computed<Row[]>(() => ledgerRows(props.account?.lines ?? []).map((r, i) => ({ ...r, seq: i })).reverse());
const months = computed(() => groupByMonth(rows.value, (r) => r.date, { currentYear: props.currentYear }));
const severalUnits = computed(() => units.value.length > 1);
const severalFunds = computed(() => funds.value.length > 1);

const information = (r: Row) => r.kind === "autopay";
const amount = (r: Row): string => {
  if (information(r)) return "";
  if (r.status === "on_its_way") return usd(r.pendingCents);
  if (r.kind === "fee") return `${usd(r.feeCents)} fee`;
  if (r.creditCents) return usd(r.creditCents);
  return `${r.amountCents > 0 ? "+" : r.amountCents < 0 ? "−" : ""}${usd(Math.abs(r.amountCents))}`;
};
const amountClass = (r: Row) =>
  r.kind === "fee" || r.creditCents || r.status === "on_its_way" ? "t-text-muted" : r.amountCents < 0 ? "text-success" : "t-text";
const balance = (r: Row) => (information(r) ? "" : balanceWords(r.balanceCents));
const meta = (r: Row) =>
  [
    day(r.date),
    severalUnits.value ? r.unitLabel : null,
    severalFunds.value && !information(r) ? r.fundName : null,
    r.feeCents && r.kind !== "fee" ? `${usd(r.feeCents)} fee` : null,
  ].filter(Boolean).join(" · ");

/** A payment has a receipt while it went through or is clearing; a returned or refunded line is not one. */
const receiptOf = (r: Row) =>
  r.transactionId && r.status !== "returned" && (r.kind === "payment" || r.kind === "credit" || r.kind === "fee") ? props.receiptHref(r.transactionId) : null;
const linkOf = (r: Row): Record<string, unknown> | null => {
  const receipt = receiptOf(r);
  if (receipt) return { to: receipt, external: true, target: "_blank" };
  if (r.chargeId && !information(r)) return { to: props.chargePath(r.chargeId) };
  return null;
};
function open(row: Row) {
  const r = row;
  const receipt = receiptOf(r);
  if (receipt) window.open(receipt, "_blank", "noopener");
  else if (r.chargeId) void navigateTo(props.chargePath(r.chargeId));
}

const columns = computed(() => [
  { key: "date", label: "Date", sortable: true, value: (r: Row) => r.seq },
  { key: "label", label: "What" },
  ...(severalUnits.value ? [{ key: "unitLabel", label: "Unit" }] : []),
  { key: "fundName", label: "Fund" },
  { key: "amountCents", label: "Amount", align: "right" as const, class: "tabular-nums" },
  { key: "balanceCents", label: "Balance", align: "right" as const, class: "tabular-nums" },
]);

const openingLabel = computed(() =>
  props.account ? `Opening balance ${formatCalendarDay(props.account.from, { month: "short", day: "numeric", year: "numeric" })}` : "Opening balance",
);
</script>

<template>
  <div class="space-y-4" data-testid="account-ledger">
    <AppFilterSheet :chips="chips" @remove="remove" @clear="clear">
      <div v-if="payers.length" class="space-y-1.5">
        <Label for="account-payer" class="type-label t-text-muted">Account</Label>
        <Select v-model="payerChoice">
          <AppSelectTrigger id="account-payer" data-testid="account-filter-payer"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Mine</SelectItem>
            <SelectItem v-for="p in payers" :key="p.id" :value="p.id">{{ p.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div class="space-y-1.5">
        <Label for="account-year" class="type-label t-text-muted">Year</Label>
        <Select v-model="yearChoice">
          <AppSelectTrigger id="account-year" data-testid="account-filter-year"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="y in years" :key="y" :value="String(y)">{{ y }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div v-if="severalUnits" class="space-y-1.5">
        <Label for="account-unit" class="type-label t-text-muted">Unit</Label>
        <Select v-model="unitChoice">
          <AppSelectTrigger id="account-unit" data-testid="account-filter-unit"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All units</SelectItem>
            <SelectItem v-for="u in units" :key="u.id" :value="u.id">{{ u.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div v-if="severalFunds" class="space-y-1.5">
        <Label for="account-fund" class="type-label t-text-muted">Fund</Label>
        <Select v-model="fundChoice">
          <AppSelectTrigger id="account-fund" data-testid="account-filter-fund"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All funds</SelectItem>
            <SelectItem v-for="f in funds" :key="f.id" :value="f.id">{{ f.name }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
    </AppFilterSheet>

    <div v-if="loading && !account" class="ios-card space-y-4 p-5" aria-busy="true" data-testid="account-loading">
      <div v-for="i in 6" :key="i" class="river-skeleton h-4" :class="i % 2 ? 'w-3/4' : 'w-1/2'" />
    </div>

    <AppEmptyState v-else-if="failed || !account" icon="lucide:circle-alert" title="Your account could not be loaded." data-testid="account-error">
      <template #actions>
        <AppButton variant="outline" data-testid="account-retry" @click="emit('retry')">Try Again</AppButton>
      </template>
    </AppEmptyState>

    <template v-else>
      <AppGroupedList v-if="yearEnd">
        <AppGroupedRow :to="yearEnd.href" external target="_blank" :title="`Your ${yearEnd.year} year-end statement is ready`" data-testid="account-year-end" />
      </AppGroupedList>

      <p v-if="account.startNote" class="type-meta px-4" data-testid="account-start">{{ account.startNote }}</p>

      <AppEmptyState
        v-if="!rows.length"
        icon="lucide:receipt"
        :title="`Nothing in ${filters.year}`"
        description="Charges and payments for this year will show here."
        data-testid="account-empty"
      />

      <template v-else>
        <div class="space-y-4 md:hidden" data-testid="account-months">
          <section v-for="m in months" :key="m.key" :aria-label="m.label" class="space-y-1.5">
            <h2 class="type-micro t-text-muted px-4" data-testid="account-month">{{ m.label }}</h2>
            <AppGroupedList>
              <component
                :is="linkOf(r) ? NuxtLink : 'div'"
                v-for="r in m.items"
                :key="r.key"
                v-bind="linkOf(r) ?? {}"
                class="flex min-h-11 items-start gap-3 px-4 py-3"
                :class="linkOf(r) ? 'ios-press' : ''"
                data-testid="account-row"
              >
                <span class="min-w-0 flex-1">
                  <span class="type-card block">{{ r.label }}</span>
                  <span class="type-meta block">{{ meta(r) }}</span>
                  <AppStatusDot v-if="r.status === 'on_its_way'" tone="info" label="On its way" />
                  <AppStatusDot v-else-if="r.status === 'returned'" tone="bad" label="Returned" />
                </span>
                <span v-if="!information(r)" class="shrink-0 text-right">
                  <span class="type-card block tabular-nums" :class="amountClass(r)">{{ amount(r) }}</span>
                  <span class="type-meta block tabular-nums">{{ balance(r) }}</span>
                </span>
              </component>
            </AppGroupedList>
          </section>
        </div>

        <div class="ios-card hidden overflow-hidden px-2 pb-2 md:block" data-testid="account-table">
          <AppDataTable :columns="columns" :rows="rows" row-key="key" @row-click="open">
            <template #cell-date="{ row }">
              <span class="t-text-muted whitespace-nowrap">{{ day((row as Row).date) }}</span>
            </template>
            <template #cell-label="{ row }">
              <span class="t-text">{{ (row as Row).label }}</span>
              <span v-if="(row as Row).feeCents && (row as Row).kind !== 'fee'" class="type-meta"> · {{ usd((row as Row).feeCents) }} fee</span>
              <AppStatusDot v-if="(row as Row).status === 'on_its_way'" class="ml-2" tone="info" label="On its way" />
              <AppStatusDot v-else-if="(row as Row).status === 'returned'" class="ml-2" tone="bad" label="Returned" />
              <a
                v-if="receiptOf(row as Row)"
                :href="receiptOf(row as Row)!"
                target="_blank"
                rel="noopener"
                class="ml-2 t-text-accent underline-offset-2 hover:underline"
                @click.stop
              >View Receipt</a>
            </template>
            <template #cell-amountCents="{ row }">
              <span class="font-medium" :class="amountClass(row as Row)">{{ amount(row as Row) }}</span>
            </template>
            <template #cell-balanceCents="{ row }">
              <span class="t-text-muted">{{ balance(row as Row) }}</span>
            </template>
          </AppDataTable>
        </div>
      </template>

      <AppGroupedList as="dl" data-testid="account-totals">
        <AppGroupedField :label="openingLabel" :value="balanceWords(account.openingCents)" data-testid="account-opening" />
        <AppGroupedField label="Balance" :value="balanceWords(account.closingCents)" strong data-testid="account-closing" />
      </AppGroupedList>
    </template>
  </div>
</template>
