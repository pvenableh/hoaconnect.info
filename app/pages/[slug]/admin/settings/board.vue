<script setup lang="ts">
// Setup's board step (components/pages/SetupBoardPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupBoardPage />
</template>
