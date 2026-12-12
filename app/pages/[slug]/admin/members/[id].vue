<script setup lang="ts">
// One member as a full page (docs/plan-ux-rollout.md W8.3): the roster's row
// opens it on a phone. Its middleware is the index's (panel-registry test).
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const route = useRoute();
</script>

<template>
  <AppResourceRecordPage type="member" :id="String(route.params.id)" />
</template>
