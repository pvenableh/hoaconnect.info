<script setup lang="ts">
// One page in the editor, for a `pages` helper (docs/spec-pages.md, "Who may
// edit"). nav-gate, as the list page.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesCommunityPageEditorPage />
</template>
