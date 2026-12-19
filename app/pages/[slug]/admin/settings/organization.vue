<script setup lang="ts">
definePageMeta({
  // settings-tab-moved: an old ?tab=modules or ?tab=payments link goes to its step page.
  middleware: ["admin", "subscription", "settings-tab-moved"],
  layout: "auth",
});
</script>

<template>
  <PagesSettingsOrganizationPage />
</template>
