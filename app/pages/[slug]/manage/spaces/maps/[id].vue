<script setup lang="ts">
// The map editor for whoever runs spaces without being an admin: a board seat
// or the `spaces` area (docs/spec-spaces.md, "Maps"). nav-gate, as the list page.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSpaceMapEditorPage />
</template>
