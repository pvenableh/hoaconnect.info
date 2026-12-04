<script setup lang="ts">
// The community's pages for an admin (docs/spec-pages.md, "Pages" › Editor).
// The same page component as /manage/pages; the routes decide who edits.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesCommunityPagesListPage />
</template>
