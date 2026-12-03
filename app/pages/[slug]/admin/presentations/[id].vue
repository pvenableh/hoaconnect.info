<script setup lang="ts">
// The deck editor for an admin (docs/spec-meeting-presentations.md). Decks are
// reached from Meetings; its writes go through /api/org/presentations.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const route = useRoute();
const presentationId = computed(() => route.params.id as string);
</script>

<template>
  <PagesPresentationEditorPage :key="presentationId" :presentation-id="presentationId" />
</template>
