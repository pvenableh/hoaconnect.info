<script setup lang="ts">
// Setup's dues step (components/pages/SetupDuesPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupDuesPage />
</template>
