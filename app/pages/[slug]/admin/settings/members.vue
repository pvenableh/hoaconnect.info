<script setup lang="ts">
// Setup's members step (components/pages/SetupMembersPage.vue).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSetupMembersPage />
</template>
