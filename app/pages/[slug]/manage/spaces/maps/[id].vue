<script setup lang="ts">
// The map editor for whoever works the `spaces` area (docs/spec-spaces.md, "Maps").
definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "spaces",
});
</script>

<template>
  <PagesSpaceMapEditorPage />
</template>
