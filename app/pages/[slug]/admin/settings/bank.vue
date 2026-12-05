<script setup lang="ts">
// Setup › Bank accounts (docs/spec-bank-accounts.md §6): admins only. The
// community's Track level and bank-feed toggle gate it (module.global reads the
// registry entry).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <BankSettings />
</template>
