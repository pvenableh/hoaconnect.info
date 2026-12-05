<script setup lang="ts">
// Receivables for a manager the admin granted Invoices and payments (`billing`;
// docs/spec-receivables.md §3, §6). The same page component as the Money hub's;
// its routes check the grant again. nav-gate admits the page when the
// receivables entry does.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesReceivablesPage />
</template>
