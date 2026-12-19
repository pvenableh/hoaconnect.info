<script setup lang="ts">
// Library (member and manager layouts): Documents · Governing documents · House rules, `?tab=`.
// The comment lives here, not in <template>: a leading comment node makes the
// page multi-root, which disables Nuxt's route transitions for it.
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});
</script>

<template>
  <LibraryHub :admin="false" />
</template>
