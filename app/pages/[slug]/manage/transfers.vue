<script setup lang="ts">
// Transfers for a manager the admin granted Invoices and payments (`billing`). What may be done is the server's.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <FundsTransfersScreen back-to="/manage" back-label="Queue" />
</template>
