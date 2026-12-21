<!-- Said on Charges and Receivables while another system bills (spec-payment-options §6.5). -->
<script setup lang="ts">
const props = defineProps<{ orgId: string }>();

const { data } = await useAsyncData(
  () => `other-system-${props.orgId}`,
  // Off before the feature is switched on, and for anyone who can't read the settings.
  () => (props.orgId ? $fetch<{ setup?: string }>("/api/org/money/ways-to-pay", { query: { orgId: props.orgId } }).catch(() => null) : Promise.resolve(null)),
  { server: false, watch: [() => props.orgId], default: () => null },
);
</script>

<template>
  <div v-if="data?.setup === 'other_system'" class="ios-card p-4" role="status" data-testid="other-system-banner">
    <p class="font-medium">Another system bills this community</p>
    <p class="type-meta">Nothing is charged here. Record charges and payments in that system.</p>
  </div>
</template>
