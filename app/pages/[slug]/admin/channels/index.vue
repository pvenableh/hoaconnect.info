<script setup lang="ts">
// The list of channels is the inbox now (docs/plan-inbox-and-presence.md §2.3).
// inbox-redirect.global sends this route there before it renders; this page
// stays so the route exists for the router to match.
definePageMeta({ layout: "auth" });
</script>

<template>
  <div />
</template>
