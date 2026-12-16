<script setup lang="ts">
// Setup › Phone line (docs/spec-phone-line.md §14.1): admins only. The server
// answers 404 to anyone else, so nobody learns the feature exists.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesPhoneLinePage />
</template>
