<script setup lang="ts">
/**
 * Receivables (docs/spec-receivables.md §6): the workspace for what is owed and
 * what came in. A manager's page leads with Who Owes, the collections desk
 * (docs/spec-payments-desk.md §5.7). Tabs: Receive (the open deposit and its payments), Payments,
 * Deposits, Payouts (spec-payments-desk §7.3), Aging, Statements. One page for the Money hub's Receivables pill
 * (`/admin/receivables`: admins and board seats) and a manager's
 * (`/manage/receivables`: the `billing` grant). Every route re-checks who may
 * do what: recording and deposits are the recorder's (an admin, a board seat
 * with money:enter, a manager with `billing`), reversing is the admin's, so
 * the pages show only those controls.
 */
import type { DepositRow, PaymentRow } from "~/components/Receivables/receivables";

const { selectedOrgId, currentOrg } = await useSelectedOrg();
const { isAdminOfCurrentDomain, canWorkArea } = useCurrentDomainAccess();
const { can } = useCapabilities();
const orgName = computed(() => (currentOrg.value?.organization as { name?: string } | undefined)?.name ?? null);

/** Another system bills (its banner says so): nothing is recorded here. */
const elsewhere = ref(false);
const canReverse = computed(() => isAdminOfCurrentDomain.value && !elsewhere.value);
const canRecord = computed(() => !elsewhere.value && (isAdminOfCurrentDomain.value || can("money:enter") || canWorkArea("billing")));

// A manager has no Payments page, so their Receivables leads with the desk.
const route = useRoute();
const managing = !!route.path?.includes("/manage/");

type Tab = "who-owes" | "receive" | "payments" | "deposits" | "payouts" | "aging" | "statements";
const TABS = [
  ...(managing ? [{ value: "who-owes", label: "Who Owes" }] : []),
  { value: "receive", label: "Receive" },
  { value: "payments", label: "Payments" },
  { value: "deposits", label: "Deposits" },
  { value: "payouts", label: "Payouts" },
  { value: "aging", label: "Aging" },
  { value: "statements", label: "Statements" },
];
const tab = ref<Tab>(TABS.some((t) => t.value === route.query.tab) ? (route.query.tab as Tab) : (TABS[0]!.value as Tab));
/** The desk's "need a name" line opens Payments on those (spec-payments-desk §18.1). */
const needsName = ref(route.query.needsName === "1");
const showNeedsName = () => {
  needsName.value = true;
  tab.value = "payments";
};

/** Bumped after a write so every tab reads again. */
const version = ref(0);
const changed = () => (version.value += 1);

const recordOpen = ref(false);
/** On a phone the Receive tab leads with its own Record a check; one button, not two. */
const phone = usePhoneLayout();
const headerRecord = computed(() => canRecord.value && !!selectedOrgId.value && !(phone.value && tab.value === "receive"));
const reversing = ref<PaymentRow | null>(null);
const reverseOpen = ref(false);
const closing = ref<DepositRow | null>(null);
const closeOpen = ref(false);
const startReverse = (p: PaymentRow) => {
  reversing.value = p;
  reverseOpen.value = true;
};
const startClose = (d: DepositRow) => {
  closing.value = d;
  closeOpen.value = true;
};
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Receivables"
        description="Record the checks and transfers that arrive, group them into bank deposits, and see who owes what."
        :primary="headerRecord ? { label: 'Record payment', icon: 'lucide:plus', testid: 'record-payment', onSelect: () => (recordOpen = true) } : undefined">
        <template #actions><GuidePanel screen="receivables" /></template>
      </AppPageHeader>

      <AppTabLine v-model="tab" :items="TABS" label="Receivables views" />

      <template v-if="selectedOrgId">
        <WaysToPayOtherSystemBanner :org-id="selectedOrgId" @other="elsewhere = $event" />
        <template v-if="tab === 'who-owes'">
          <PaymentTestModeBand :org-id="selectedOrgId" />
          <PaymentCollectionsDesk :org-id="selectedOrgId" :version="version" :charge-links="false" @changed="changed" @needs-name="showNeedsName" />
        </template>
        <ReceivablesReceiveTab v-else-if="tab === 'receive'" :org-id="selectedOrgId" :can-record="canRecord" :version="version" @record="recordOpen = true" @close="startClose" @changed="changed" />
        <ReceivablesPaymentsTab
          v-else-if="tab === 'payments'"
          :org-id="selectedOrgId"
          :can-record="canRecord"
          :can-reverse="canReverse"
          :version="version"
          :start-needs-name="needsName"
          @reverse="startReverse"
          @changed="changed"
        />
        <ReceivablesDepositsTab v-else-if="tab === 'deposits'" :org-id="selectedOrgId" :can-record="canRecord" :version="version" @close="startClose" @changed="changed" />
        <ReceivablesPayoutsTab v-else-if="tab === 'payouts'" :org-id="selectedOrgId" :version="version" />
        <ReceivablesAgingTab v-else-if="tab === 'aging'" :org-id="selectedOrgId" :version="version" />
        <ReceivablesStatementsTab v-else :org-id="selectedOrgId" :org-name="orgName" />

        <ReceivablesRecordPaymentSheet v-if="canRecord" v-model:open="recordOpen" :org-id="selectedOrgId" @recorded="changed" />
        <ReceivablesReversePaymentSheet v-if="canReverse" v-model:open="reverseOpen" :org-id="selectedOrgId" :payment="reversing" @done="changed" />
        <ReceivablesCloseDepositSheet v-if="canRecord" v-model:open="closeOpen" :org-id="selectedOrgId" :deposit="closing" @done="changed" />
      </template>
    </PageContainer>
  </div>
</template>
