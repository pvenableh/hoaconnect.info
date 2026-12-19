<!--
  Setup › Features: which apps the community uses. The Modules form, on the
  setup step frame (Setup/StepFrame.vue), so it reads as a step while setting
  up and as a plain settings page once the community runs.
-->
<script setup lang="ts">
const { selectedOrgId } = await useSelectedOrg();
const { organization, pending, updated } = useSettingsOrganization(selectedOrgId);
const frame = ref<{ refresh: () => Promise<void> } | null>(null);

function saved(org: any) {
  updated(org, "Features saved");
  frame.value?.refresh();
}
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="features"
    title="Features"
    description="Turn on the apps your community will use. You can change these at any time."
  >
    <!-- Browser-only: the row is read in the browser, so a server copy drew nothing. -->
    <ClientOnly>
      <div v-if="!organization" class="py-16 flex justify-center">
        <span v-if="pending" class="spinner-ios" role="status" aria-label="Loading features" />
      </div>
      <SettingsModulesForm v-else-if="organization" :organization="organization" @updated="saved" />
      <template #fallback>
        <div class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading features" /></div>
      </template>
    </ClientOnly>
  </SetupStepFrame>
</template>
