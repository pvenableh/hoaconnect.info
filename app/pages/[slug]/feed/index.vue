<script setup lang="ts">
/**
 * The Building feed: announcements, documents and mail as they happen, with
 * reactions and comments. Its own page since the hybrid home
 * (docs/plan-home-hybrid.md step 16); `/?tab=building` redirects here. The
 * `feed` module gates the route (registry entry `building`).
 */
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId, isAdmin, isBoardMember, isMember } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const isBoard = computed(() => isAdmin.value || isBoardMember.value);
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Building" description="Everything happening in your community. React and join the conversation.">
        <template #actions>
          <AppButton variant="outline" size="sm" as-child>
            <NuxtLink :to="buildOrgPath('/polls')">
              <Icon name="lucide:bar-chart-3" class="size-4" />
              Decisions
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>
      <FeedActivityFeed :organization-id="selectedOrgId" :is-board="isBoard" :is-member="isMember" />
    </PageContainer>
  </div>
</template>
