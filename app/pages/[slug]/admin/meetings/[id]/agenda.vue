<script setup lang="ts">
// A meeting's agenda editor, for an admin. The manage mirror is for a property
// manager or a helper or committee holding the meetings area.
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
const route = useRoute();
const meetingId = computed(() => route.params.id as string);
</script>

<template>
  <PagesMeetingAgendaPage :key="meetingId" :meeting-id="meetingId" />
</template>
