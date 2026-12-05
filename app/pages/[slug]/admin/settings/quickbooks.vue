<script setup lang="ts">
// Setup › QuickBooks (docs/spec-quickbooks.md §6): admins connect, map funds and
// disconnect. The Track level's `quickbooks` module gates it (module.global
// reads the registry entry).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <QuickBooksSettings />
</template>
