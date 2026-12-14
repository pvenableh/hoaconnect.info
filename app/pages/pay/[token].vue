<script setup lang="ts">
/**
 * The public pay-link page (docs/spec-pay-link.md §6.1): `/pay/<token>`. No
 * app chrome and no sign-in; `PaymentPayLinkPage` holds the states. The bill
 * is read in the browser only, so a mail scanner that fetches the page reads
 * nothing about the household and counts no open.
 */
definePageMeta({ layout: false });

const route = useRoute();
const token = computed(() => String(route.params.token || ""));
const returned = computed(() => (route.query.redirect_status ? String(route.query.redirect_status) : null));
useWorkspaceAppearance();
</script>

<template>
  <PaymentPayLinkPage :key="token" :token="token" :returned="returned" :account="route.query.account === '1'" :preview="route.query.preview != null" />
</template>
