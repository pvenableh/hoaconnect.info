<script setup lang="ts">
/** Where `/p/<code>` sends an unknown or turned-off code (spec-pay-link §2.3). */
definePageMeta({ layout: false });

const route = useRoute();
useWorkspaceAppearance();
</script>

<template>
  <PaymentPayLinkPage only="invalid" :wait="route.query.wait === '1'" />
</template>
