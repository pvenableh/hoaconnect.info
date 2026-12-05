<script setup lang="ts">
// Building access (docs/spec-connections.md, "Pages"): admins and whoever
// works the `security` area. Its reads go through /api/org/security, which
// checks again and logs every view. nav-gate admits the page when the
// `security` entry does (the area, or admin, and the `security` module).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesBuildingAccessPage />
</template>
