<script setup lang="ts">
// Bookkeeping for an outside firm holding the `bookkeeper` grant
// (docs/spec-payments-desk.md §20.4, D-51): the monthly bookkeeper's pack and a
// link to Financial reports. nav-gate admits the page when the bookkeeping entry
// does; the routes decide again.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesBookkeepingPage />
</template>
