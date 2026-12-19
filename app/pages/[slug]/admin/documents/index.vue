<script setup lang="ts">
// Library (admin layout): Documents · Governing documents · House rules · Files, `?tab=`.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <LibraryHub :admin="true" />
</template>
