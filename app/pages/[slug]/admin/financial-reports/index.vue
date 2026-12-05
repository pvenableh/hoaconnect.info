<script setup lang="ts">
// nav-gate: admins, every board seat (money:read) and a manager with Documents;
// who may post, publish or withdraw is the server's (docs/spec-finance-levels.md §3).
// The comment lives here, not in <template>: a leading comment node makes the
// page multi-root, which disables Nuxt's route transitions for it.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesFinancialReportsPage />
</template>
