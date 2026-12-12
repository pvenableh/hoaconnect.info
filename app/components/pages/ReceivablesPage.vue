<script setup lang="ts">
/**
 * Receivables (docs/spec-receivables.md §6): the workspace for what is owed and
 * what came in. Tabs: Receive (the open deposit and its payments), Payments,
 * Deposits, Aging, Statements. One page for the Money hub's Receivables pill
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

const canReverse = computed(() => isAdminOfCurrentDomain.value);
const canRecord = computed(() => isAdminOfCurrentDomain.value || can("money:enter") || canWorkArea("billing"));

type Tab = "receive" | "payments" | "deposits" | "aging" | "statements";
const TABS = [
  { value: "receive", label: "Receive" },
  { value: "payments", label: "Payments" },
  { value: "deposits", label: "Deposits" },
  { value: "aging", label: "Aging" },
  { value: "statements", label: "Statements" },
];
const route = useRoute();
const tab = ref<Tab>(TABS.some((t) => t.value === route.query.tab) ? (route.query.tab as Tab) : "receive");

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
        description="Record the cheques and transfers that arrive, group them into bank deposits, and see who owes what."
        :primary="headerRecord ? { label: 'Record payment', icon: 'lucide:plus', testid: 'record-payment', onSelect: () => (recordOpen = true) } : undefined"
      />

      <AppTabLine v-model="tab" :items="TABS" label="Receivables views" />

      <template v-if="selectedOrgId">
        <ReceivablesReceiveTab v-if="tab === 'receive'" :org-id="selectedOrgId" :can-record="canRecord" :version="version" @record="recordOpen = true" @close="startClose" @changed="changed" />
        <ReceivablesPaymentsTab
          v-else-if="tab === 'payments'"
          :org-id="selectedOrgId"
          :can-record="canRecord"
          :can-reverse="canReverse"
          :version="version"
          @reverse="startReverse"
          @changed="changed"
        />
        <ReceivablesDepositsTab v-else-if="tab === 'deposits'" :org-id="selectedOrgId" :can-record="canRecord" :version="version" @close="startClose" @changed="changed" />
        <ReceivablesAgingTab v-else-if="tab === 'aging'" :org-id="selectedOrgId" :version="version" />
        <ReceivablesStatementsTab v-else :org-id="selectedOrgId" :org-name="orgName" />

        <ReceivablesRecordPaymentSheet v-if="canRecord" v-model:open="recordOpen" :org-id="selectedOrgId" @recorded="changed" />
        <ReceivablesReversePaymentSheet v-if="canReverse" v-model:open="reverseOpen" :org-id="selectedOrgId" :payment="reversing" @done="changed" />
        <ReceivablesCloseDepositSheet v-if="canRecord" v-model:open="closeOpen" :org-id="selectedOrgId" :deposit="closing" @done="changed" />
      </template>
    </PageContainer>
  </div>
</template>
