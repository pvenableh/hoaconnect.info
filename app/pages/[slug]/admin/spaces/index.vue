<script setup lang="ts">
// Spaces for an admin (docs/spec-spaces.md, "Pages" › Run). The same page
// component as /manage/spaces; the routes decide who runs spaces.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSpacesRunPage />
</template>
