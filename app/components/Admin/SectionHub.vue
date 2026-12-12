<script setup lang="ts">
// Shared landing for an admin section ("hub"): the page header, an intro slot,
// then grouped inset rows (the settings shape, plan-ux-rollout W12.1) that
// drill into the section's individual features.
export interface HubItem {
  label: string;
  description: string;
  icon: string; // lucide name, with or without the i-lucide- prefix
  to: string;
  show?: boolean;
}
export interface HubGroup {
  label?: string;
  description?: string;
  items: HubItem[];
}

const props = defineProps<{
  eyebrow?: string;
  title: string;
  subtitle?: string;
  groups: HubGroup[];
}>();

const { buildOrgPath } = useOrgNavigation();

const iconName = (icon: string) =>
  icon.includes(":") || icon.startsWith("i-") ? icon : `lucide:${icon}`;

// Drop hidden items, then drop any group left empty.
const visibleGroups = computed(() =>
  props.groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.show !== false) }))
    .filter((g) => g.items.length > 0)
);
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-8">
      <AppPageHeader :eyebrow="eyebrow" :title="title" :description="subtitle" />

      <!--
        Anything a hub wants to SAY before it lists where to go. Settings is the
        one hub that still lands on cards by design, and this is where it earns
        the visit — see Admin/SettingsGlance.vue.
      -->
      <slot name="intro" />

      <!-- Every card in this hub is gated off for this community. -->
      <div v-if="!visibleGroups.length" class="ios-card">
        <AppEmptyState
          icon="lucide:layout-grid"
          title="Nothing here yet"
          description="The features for this section aren't enabled yet."
        >
          <AppButton variant="outline" size="sm" as-child>
            <NuxtLink :to="buildOrgPath('/admin/settings/organization?tab=modules')">
              Turn features on
            </NuxtLink>
          </AppButton>
        </AppEmptyState>
      </div>

      <!-- The settings shape (plan-ux-rollout 2.9, W12.1): each group is a
           grouped inset list, as iOS Settings; a row drills into its page. The
           same list at the desk, two groups to a row. -->
      <div class="section-hub__groups">
        <section
          v-for="(group, gi) in visibleGroups"
          :key="gi"
          class="space-y-2"
          :aria-labelledby="group.label ? `section-hub-${gi}` : undefined"
          :aria-label="group.label ? undefined : title"
        >
          <h2 v-if="group.label" :id="`section-hub-${gi}`" class="type-meta px-4">{{ group.label }}</h2>
          <AppGroupedList as="ul">
            <li v-for="item in group.items" :key="item.label">
              <AppGroupedRow :to="item.to" :icon="iconName(item.icon)" :title="item.label" :meta="item.description" />
            </li>
          </AppGroupedList>
          <p v-if="group.description" class="type-meta px-4">{{ group.description }}</p>
        </section>
      </div>
    </PageContainer>
  </div>
</template>

<style scoped>
.section-hub__groups {
  display: grid;
  gap: 1.5rem;
  align-items: start;
}
@media (min-width: 1024px) {
  .section-hub__groups {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
