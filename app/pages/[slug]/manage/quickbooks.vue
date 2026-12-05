<script setup lang="ts">
// QuickBooks for a manager the admin granted Invoices and payments (`billing`;
// docs/spec-quickbooks.md §3, §6): status, Sync now, the log and customer
// matching. Connecting and fund mapping stay the admin's. nav-gate admits the
// page when the quickbooks-mgr entry does.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <QuickBooksSettings back-to="/manage" back-label="Queue" />
</template>
