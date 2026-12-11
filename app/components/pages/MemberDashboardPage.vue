<script setup lang="ts">
/**
 * The member's home (docs/plan-home-hybrid.md step 15): owners, tenants, board
 * members and team helpers, and an admin previewing the member view. The shell
 * — what needs them as a stack, their tiles, What's new — with "New request"
 * as the header action for someone who lives here.
 *
 * Gone from the home: the pills, the Overview/Building tabs (the feed is /feed),
 * the glance cards, the board stat cards, the portal grid (the nav carries every
 * area), the household summary, the board status card, the contact card (now
 * the "Management" tile) and the admin link (the preview banner has it).
 */
import { homeFor } from "#core/shared/home/roles";
import { emptyRoleContext } from "#core/shared/roles/role-context";

const { selectedOrgId, isOwner, isTenant, isBoardMember } = await useSelectedOrg();
const { isEnabled } = useModules();
const { context: serverContext, load: loadRoleContext } = useRoleContext();
await loadRoleContext();
const { shell } = useHomeShell();

// The member view: the admin hat is dropped (an admin previewing sees what a
// resident sees; the admin's own home is DashboardPage).
const roleContext = computed(() => {
  const server = serverContext.value;
  if (server && server.orgId === selectedOrgId.value) return { ...server, hats: { ...server.hats, admin: false } };
  const c = emptyRoleContext(selectedOrgId.value);
  c.residency = isOwner.value ? "owner" : isTenant.value ? "tenant" : "none";
  c.hats = { board: isBoardMember.value, manager: false, admin: false };
  return c;
});
const newRequest = computed(() => homeFor(roleContext.value).header === "new-request" && isEnabled("requests"));

const showNewRequest = ref(false);
const onRequestCreated = () => (showNewRequest.value = false);
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
      <HomePage v-bind="shell" :role-context="roleContext" :organization-id="selectedOrgId" data-testid="member-home">
        <template #actions>
          <AppButton v-if="newRequest" size="sm" data-testid="home-new-request" @click="showNewRequest = true">
            <Icon name="lucide:plus" class="size-4" />
            New request
          </AppButton>
        </template>
        <template #after>
          <!-- Install: below the work, never above what the resident owes. -->
          <AppInstallCard />
        </template>
      </HomePage>

      <AppBottomSheet v-model:open="showNewRequest" title="New request">
        <RequestsRequestForm
          :organization-id="selectedOrgId"
          :allowed-types="['question', 'maintenance', 'arc', 'complaint']"
          @created="onRequestCreated"
          @cancel="showNewRequest = false"
        />
      </AppBottomSheet>
    </PageContainer>
  </div>
</template>
