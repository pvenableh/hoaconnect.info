<script setup lang="ts">
// Money hub › Past Years (docs/spec-past-books.md §14): admins, every board
// seat (money:read) and the bookkeeper read it; labelling and uploading are the
// routes' own checks (§11). nav-gate admits the page when a past-years entry
// does (payments or funds on).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PastBooksWorksheet />
</template>
