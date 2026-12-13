<script setup lang="ts">
// One payout as a full page (docs/spec-payments-desk.md §9): what a phone
// opens. The same PayoutPanel the desk slides over; the route decides who may
// read it.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const route = useRoute();
</script>

<template>
  <AppResourceRecordPage type="payout" :id="String(route.params.id)" />
</template>
