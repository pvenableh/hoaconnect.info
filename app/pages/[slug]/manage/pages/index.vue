<script setup lang="ts">
// The community's pages for whoever works the `pages` area without being an
// admin (docs/spec-pages.md, "Who may edit"; Decided 3). The admin's page
// component; its reads and writes go through /api/org/pages, which checks
// again. nav-gate admits the page when the pages-mgr entry does.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesCommunityPagesListPage />
</template>
