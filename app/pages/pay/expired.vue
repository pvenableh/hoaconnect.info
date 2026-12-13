<script setup lang="ts">
/** Where `/p/<code>` sends an expired code; `?l=` asks for a new link (spec-pay-link §2.6). */
definePageMeta({ layout: false });

const route = useRoute();
useWorkspaceAppearance();
</script>

<template>
  <PaymentPayLinkPage only="expired" :handle="route.query.l ? String(route.query.l) : null" />
</template>
