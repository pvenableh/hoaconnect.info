<script setup lang="ts">
// The deck editor for a property manager with the meetings grant, or a helper
// or committee holding the area (docs/spec-delegation.md). The admin's page
// component; /api/org/presentations checks the area again.
definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "meetings",
});

const route = useRoute();
const presentationId = computed(() => route.params.id as string);
</script>

<template>
  <PagesPresentationEditorPage :key="presentationId" :presentation-id="presentationId" />
</template>
