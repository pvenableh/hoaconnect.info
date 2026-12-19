<script setup lang="ts">
// Setup's building step (components/pages/SetupBuildingPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupBuildingPage />
</template>
