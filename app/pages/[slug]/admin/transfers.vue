<script setup lang="ts">
// Money hub › Transfers: every board seat (money:read). What may be done is the server's.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <FundsTransfersScreen back-to="/admin/payments" back-label="Money" />
</template>
