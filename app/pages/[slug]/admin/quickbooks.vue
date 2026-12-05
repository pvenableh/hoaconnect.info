<script setup lang="ts">
// Money hub › QuickBooks (docs/spec-quickbooks.md §3): admins and every board
// seat read the status and the sync log (money:read). Connecting, matching and
// fund mapping show only for whom the status answer's `access` allows. nav-gate
// admits the page when the quickbooks-admin entry does (Track level, module on).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <QuickBooksSettings back-to="/admin/payments" back-label="Money" />
</template>
