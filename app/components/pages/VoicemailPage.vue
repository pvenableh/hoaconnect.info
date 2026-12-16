<script setup lang="ts">
/**
 * Voicemail (docs/spec-phone-line.md §14.9): the voicemails this person may
 * hear, newest first, with the one named in `?call=` open. Anything they may
 * not hear, or that is gone, is "That message isn't available." The server
 * decides who hears what (§9.1); this page only lists what it answers.
 */
const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
await useSelectedOrg();

const call = computed(() => (typeof route.query.call === "string" && route.query.call ? route.query.call : null));

useHead({ title: "Voicemail" });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader :back-to="buildOrgPath('/')" back-label="Home" title="Voicemail" />
      <PhoneLineCalls scope="mine" :open-id="call" />
    </PageContainer>
  </div>
</template>
