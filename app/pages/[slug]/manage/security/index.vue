<script setup lang="ts">
// Building access in the manager layout (docs/spec-connections.md, "Pages"):
// the same page as /security, for a manager granted "See building access".
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesBuildingAccessPage />
</template>
