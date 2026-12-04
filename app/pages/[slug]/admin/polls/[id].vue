<script setup lang="ts">
// The decision editor for an admin or a board seat (docs/spec-decisions.md,
// "Pages" › Editor); `new` starts one. Its writes go through /api/org/polls,
// which checks again that the caller runs decisions here.
definePageMeta({
  middleware: ["admin-or-board", "subscription"],
  layout: "auth",
});

const route = useRoute();
const decisionId = computed(() => route.params.id as string);
</script>

<template>
  <PagesDecisionEditorPage :key="decisionId" :decision-id="decisionId" />
</template>
