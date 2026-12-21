<script setup lang="ts">
// Money hub › Ways to pay: every board seat reads it (money:read); what may be
// changed comes from the route's `access`.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <WaysToPaySettings back-to="/admin/payments" back-label="Money" />
</template>
