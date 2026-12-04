<script setup lang="ts">
// Spaces for a property manager with the grant, or a helper or committee
// holding the `spaces` area (docs/spec-spaces.md, Decided 6). The admin's page
// component; its reads and writes go through /api/org/spaces, which checks the
// area again.
definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "spaces",
});
</script>

<template>
  <PagesSpacesRunPage />
</template>
