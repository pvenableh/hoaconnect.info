<script setup lang="ts">
// Setup's features step (components/pages/SetupFeaturesPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupFeaturesPage />
</template>
