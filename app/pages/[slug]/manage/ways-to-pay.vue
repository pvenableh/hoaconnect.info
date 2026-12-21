<script setup lang="ts">
// Ways to pay for a manager the admin granted Invoices and payments (`billing`):
// switching methods and the fee payer; where money is sent stays the admin's.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <WaysToPaySettings back-to="/manage" back-label="Queue" />
</template>
