<script setup lang="ts">
// The community's pages for a member (docs/spec-pages.md, "Nav"; Decided 5).
// Who sees which page is the route's; the module is module.global's.
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesCommunityPagesBrowsePage />
</template>
