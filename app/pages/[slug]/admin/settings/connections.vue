<script setup lang="ts">
// Setup › Connections (docs/spec-connections.md, "Pages"): admins only.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSettingsConnectionsPage />
</template>
