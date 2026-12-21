<!--
  My account (/[slug]/payments/account, docs/spec-payments-owner.md §5): the
  household's running ledger, a statement for any period, the year-end
  statement and each payment's receipt. One read: GET /api/org/money/my-account.
  Under it, Earlier history: past years the board shared (PB.7a), read apart.
-->
<script setup lang="ts">
import type { MyAccount } from "#core/shared/money/my-account";
import { usd } from "#core/shared/money/owner-balance";
import type { AccountFilters } from "~/components/Payment/AccountLedger.vue";
import type { Fact, HeaderMoreItem } from "~/components/App/header-types";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId, currentOrg } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const orgName = computed(() => (currentOrg.value?.organization as { name?: string } | undefined)?.name ?? null);

const currentYear = new Date().getFullYear();
const filters = ref<AccountFilters>({ year: currentYear, unitId: "", fundId: "", payer: "" });

const { data: account, status, error, refresh } = await useAsyncData(
  `my-account-${selectedOrgId.value}`,
  async (): Promise<MyAccount | null> => {
    if (!selectedOrgId.value) return null;
    const f = filters.value;
    return await $fetch<MyAccount>("/api/org/money/my-account", {
      query: {
        orgId: selectedOrgId.value,
        ...(f.year !== currentYear ? { year: f.year } : {}),
        ...(f.unitId ? { unitId: f.unitId } : {}),
        ...(f.fundId ? { fundId: f.fundId } : {}),
        ...(f.payer ? { payer: f.payer } : {}),
      },
    });
  },
  { watch: [selectedOrgId, filters], server: false }
);
// server: false, so the server renders "idle": that is loading too.
const loading = computed(() => status.value === "idle" || status.value === "pending");

const pdfQuery = () => `orgId=${encodeURIComponent(selectedOrgId.value ?? "")}${filters.value.payer ? `&payer=${encodeURIComponent(filters.value.payer)}` : ""}`;
const receiptHref = (transactionId: string) => `/api/org/money/receipts/${encodeURIComponent(transactionId)}.pdf?orgId=${encodeURIComponent(selectedOrgId.value ?? "")}`;
const chargePath = (id: string) => buildOrgPath(`/payments/${id}`);
// The newest past year with lines: its statement is ready from January 1.
const yearEnd = computed(() => {
  const year = account.value?.years.find((y) => y < currentYear);
  return year ? { year, href: `/api/org/money/statements/year-end.pdf?year=${year}&${pdfQuery()}` } : null;
});

const statementOpen = ref(false);
const facts = computed<Fact[]>(() => {
  const a = account.value;
  if (!a) return [];
  const b = a.balance;
  if (!b?.everCharged || b.asOf.source === "quickbooks_loading") return [];
  return [{ value: usd(b.leftCents), noun: "left to pay" }, ...(b.onItsWayCents > 0 ? [{ value: usd(b.onItsWayCents), noun: "on its way" }] : [])];
});
const more = computed<HeaderMoreItem[]>(() => [
  { label: "Statement for a Period…", icon: "lucide:file-down", testid: "account-statement", onSelect: () => { statementOpen.value = true; } },
  ...(yearEnd.value
    ? [{ label: `Year-End Statement ${yearEnd.value.year}`, icon: "lucide:file-text", testid: "account-year-end-menu", onSelect: () => { window.open(yearEnd.value!.href, "_blank", "noopener"); } }]
    : []),
]);
</script>

<template>
  <div class="ui-kit min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader title="My account" :back-to="buildOrgPath('/payments')" back-label="Payments" :facts="facts" :more="more">
        <template #actions><GuidePanel screen="owner-account" /></template>
      </AppPageHeader>
      <PaymentTestModeBand :org-id="selectedOrgId" />
      <!-- The whole account as of today, whatever the ledger below is filtered to (§5A.3). -->
      <PaymentBalanceLines v-if="account?.balance?.everCharged" :balance="account.balance" href="#account-ledger" />
      <PaymentAccountLedger
        id="account-ledger"
        v-model:filters="filters"
        :account="account ?? null"
        :loading="loading"
        :failed="!!error"
        :current-year="currentYear"
        :charge-path="chargePath"
        :receipt-href="receiptHref"
        :year-end="yearEnd"
        @retry="refresh()"
      />
      <!-- Past years the board shared: reference beside the account, never in it (PB.7a). -->
      <PaymentEarlierHistory :org-id="selectedOrgId ?? null" />
      <PaymentStatementSheet
        :open="statementOpen"
        :org-id="selectedOrgId"
        :org-name="orgName"
        :units="account?.units ?? []"
        :funds="account?.funds ?? []"
        :payer="filters.payer"
        @close="statementOpen = false"
      />
    </PageContainer>
  </div>
</template>
