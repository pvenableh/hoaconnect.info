<script setup lang="ts">
// Setup's payments step (components/pages/SetupPaymentsPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupPaymentsPage />
</template>
