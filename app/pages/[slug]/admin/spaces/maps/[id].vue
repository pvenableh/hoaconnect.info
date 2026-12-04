<script setup lang="ts">
// The map editor for an admin (docs/spec-spaces.md, "Maps").
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSpaceMapEditorPage />
</template>
