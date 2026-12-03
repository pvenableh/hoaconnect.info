<script setup lang="ts">
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <!-- A Setup pill like Users & roles: the pill row is the way back, so no
           back link (it pointed at Requests, from before Teams moved to Setup). -->
      <AppPageHeader
        title="Teams"
        description="Create committees, and choose on each team page what its members can work on."
      />

      <TeamsTeamManager />
    </PageContainer>
  </div>
</template>
