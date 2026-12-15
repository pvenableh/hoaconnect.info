<script setup lang="ts">
// A meeting's minutes editor for a property manager with the meetings grant, or a
// helper or committee holding the area (docs/spec-delegation.md). The admin's page
// component; /api/org/meetings checks the area again.
definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "meetings",
});
const route = useRoute();
const meetingId = computed(() => route.params.id as string);
</script>

<template>
  <PagesMeetingMinutesPage :key="meetingId" :meeting-id="meetingId" />
</template>
