<script setup lang="ts">
// Money hub › Bank (docs/spec-bank-accounts.md §6): admins and every board seat
// read it (money:read); matching is the routes' own check. nav-gate admits the
// page when the bank-admin entry does (Track level, bank feed on).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <BankFeed />
</template>
