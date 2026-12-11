<script setup lang="ts">
definePageMeta({
  middleware: ["channel-access", "subscription"],
  layout: "auth",
  // The Messages app: full height inside the workspace shell, with its own
  // header; at 1024px and up the rail slides off until the roster's toggle.
  immersive: true,
  // No route animation when switching channels — just swap the content.
  pageTransition: false,
});

// Org id from the awaited selected-org state — the reliable, app-wide source the
// rest of /[slug]/admin uses (activeHoa can be briefly null on client nav).
const { selectedOrgId } = await useSelectedOrg();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();

</script>

<template>
  <div class="h-full min-h-0">
    <ClientOnly>
      <template #fallback>
        <div class="h-full flex items-center justify-center"><div class="spinner-ios" /></div>
      </template>
      <ChannelsWorkspace
        v-if="selectedOrgId"
        :organization-id="selectedOrgId"
        :is-admin="isAdminOfCurrentDomain"
      />
    </ClientOnly>
  </div>
</template>
