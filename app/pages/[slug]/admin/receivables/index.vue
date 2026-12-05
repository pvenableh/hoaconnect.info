<script setup lang="ts">
// Receivables for the Money hub (docs/spec-receivables.md §6): admins and every
// board seat read it (money:read); recording and reversing are the routes' own
// checks. nav-gate admits the page when the receivables-admin entry does (and
// the receivables module is on at the community's finance level).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesReceivablesPage />
</template>
