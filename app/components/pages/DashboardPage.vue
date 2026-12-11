<script setup lang="ts">
/**
 * The admin's home (docs/plan-home-hybrid.md step 14): the shell — what needs
 * them as a stack, their tiles, What's new — with "New ▾" as the one header
 * action. The tabs, the widget grid and its gallery, the chart rail and the
 * ambient background are gone from the home: the charts live on their hubs
 * (Payments, Requests, Members, Email activity) and the tiles link there; the
 * Building feed is its own page (/feed).
 */
const { selectedOrgId } = await useSelectedOrg();
const { load: loadRoleContext } = useRoleContext();
await loadRoleContext();
const { shell, formsAllowed } = useHomeShell();
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
      <HomePage v-bind="shell" :organization-id="selectedOrgId" data-testid="admin-home">
        <template #actions>
          <HomeNewMenu :forms-allowed="formsAllowed" />
        </template>
        <template #after>
          <!-- Install: below the work, never above it. Renders nothing unless this
               device can add the app and has not dismissed it on this build. -->
          <AppInstallCard />
        </template>
      </HomePage>
    </PageContainer>
  </div>
</template>
