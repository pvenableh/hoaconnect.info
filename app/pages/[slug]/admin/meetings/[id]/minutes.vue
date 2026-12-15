<script setup lang="ts">
// A meeting's minutes editor, for an admin. The manage mirror is for a property
// manager or a helper or committee holding the meetings area. The Board Room's
// decision records live apart, at admin/meetings/minutes/[id].
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
const route = useRoute();
const meetingId = computed(() => route.params.id as string);
</script>

<template>
  <PagesMeetingMinutesPage :key="meetingId" :meeting-id="meetingId" />
</template>
