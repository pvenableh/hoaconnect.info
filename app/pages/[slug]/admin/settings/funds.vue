<script setup lang="ts">
// Setup › Funds (docs/spec-funds.md §6, Q8): admins only.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSettingsFundsPage />
</template>
