<script setup lang="ts">
/** Bank Loans (docs/plan-loan-tracking.md §6.3): for the board; admins and the Treasurer add. */
import { failureReason } from "#core/shared/failure-reason";
import type { LoanList } from "#core/server/utils/loans";
import LoanCard from "~/components/Finances/Loan/LoanCard.vue";
import LoanSheet from "~/components/Finances/Loan/LoanSheet.vue";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
// On a cold load the server asks with the reader's own sign-in.
const requestFetch = useRequestFetch();
const { data, error } = await useAsyncData(
  () => `loans-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? requestFetch<LoanList>("/api/org/loans", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(null)),
  { watch: [selectedOrgId] },
);
const adding = ref(false);
</script>

<template>
  <PageContainer>
    <NuxtLink :to="buildOrgPath('/finances')" class="type-meta">Finances</NuxtLink>
    <AppPageHeader title="Bank Loans" description="Money the association owes a lender. Loans between your own funds are on Transfers.">
      <template #actions>
        <AppButton v-if="data?.canManage" data-testid="loan-add" @click="adding = true">Add a Loan</AppButton>
      </template>
    </AppPageHeader>

    <p v-if="error" role="alert" class="text-sm text-destructive">{{ failureReason(error, "Couldn't load the loans.") }}</p>
    <div v-else-if="data && !data.loans.length" class="rounded-lg border p-4" data-testid="loans-empty">
      <p class="type-card">No loans recorded</p>
      <p class="type-meta">Start with what it was for. You can add the papers later.</p>
    </div>
    <div v-else class="space-y-3 mt-4">
      <LoanCard v-for="loan in data?.loans ?? []" :key="loan.id" :loan="loan">
        <NuxtLink :to="buildOrgPath(`/finances/loans/${loan.id}`)" class="text-sm underline">See the Loan</NuxtLink>
      </LoanCard>
    </div>

    <LoanSheet v-if="data?.canManage" v-model:open="adding" :org-id="selectedOrgId!" :options="data.options" @saved="(id) => navigateTo(buildOrgPath(`/finances/loans/${id}`))" />
  </PageContainer>
</template>
