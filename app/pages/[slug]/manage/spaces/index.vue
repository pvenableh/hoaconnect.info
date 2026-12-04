<script setup lang="ts">
// Spaces for whoever runs them without being an admin (docs/spec-spaces.md,
// "Who may do what"): a board seat, a property manager with the grant, or a
// helper or committee holding the `spaces` area (Decided 6). The admin's page
// component; its reads and writes go through /api/org/spaces, which checks
// again. nav-gate admits the page when the spaces-mgr or spaces-board entry
// does.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesSpacesRunPage />
</template>
