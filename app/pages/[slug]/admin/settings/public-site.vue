<script setup lang="ts">
// Setup's public-site step (components/pages/SetupSitePage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupSitePage />
</template>
