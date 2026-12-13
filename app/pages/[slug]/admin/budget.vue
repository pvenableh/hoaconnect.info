<script setup lang="ts">
// Money hub › Budget (docs/plan-finance-dashboard.md §5a): the admin and the
// Treasurer (money:bill). nav-gate admits the page when the budget-admin entry
// does; what may be read or written is the routes' own check.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesBudgetPage />
</template>
