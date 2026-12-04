<script setup lang="ts">
// One page in the editor, for an admin (docs/spec-pages.md, "Pages" › Editor).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesCommunityPageEditorPage />
</template>
