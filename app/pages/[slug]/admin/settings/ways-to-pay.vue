<script setup lang="ts">
// Setup › Ways to pay (docs/spec-payment-options.md §6.1): admins switch
// methods, enter where money is sent and pick the setup.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <WaysToPaySettings />
</template>
