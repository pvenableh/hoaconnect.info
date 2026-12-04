<script setup lang="ts">
// The decision editor for a property manager with the feedback grant, or a
// helper or committee holding the area (docs/spec-delegation.md). The admin's
// page component; /api/org/polls checks the area again.
definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "feedback",
});

const route = useRoute();
const decisionId = computed(() => route.params.id as string);
</script>

<template>
  <PagesDecisionEditorPage :key="decisionId" :decision-id="decisionId" />
</template>
