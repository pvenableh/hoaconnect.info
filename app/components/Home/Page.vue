<script setup lang="ts">
/**
 * HomePage — the three bands every role's home is made of
 * (docs/plan-unified-experience.md §5): Needs you, At a glance, What's new.
 *
 * Which content each band holds comes from `homeFor(roleContext)`; this shell
 * only places it. Each band is a slot that receives its content keys, so a role
 * page (Sessions 8 and 9) maps keys to components without touching the layout.
 * Until a page fills a band, Needs you falls back to the stacks and At a glance
 * to the rail, which is today's admin home.
 */
import { homeFor, type HomeBands } from "#core/shared/home/roles";
import type { RoleContext } from "#core/shared/roles/role-context";

const props = defineProps<{
  /** The person's resolved context for this community. */
  roleContext: RoleContext | null | undefined;
  organizationId?: string | null;
  /** The page has nothing for At a glance today: no band, and not the rail,
   *  whose community counts are an admin's (a resident reads only their own unit). */
  hideGlance?: boolean;
}>();

const bands = computed<HomeBands>(() => homeFor(props.roleContext));
</script>

<template>
  <div class="home-page space-y-6" data-home-page :data-home-roles="bands.roles.join(' ')">
    <section v-if="bands.lead.length" aria-label="Key figures" data-home-band="lead">
      <slot name="lead" :keys="bands.lead" />
    </section>
    <!-- A role's needs are several groups, each its own eyebrow and list
         (approvals, acknowledgments, forms, the person's own): one even gap. -->
    <section v-if="bands.needs.length" aria-label="Needs you" data-home-band="needs" class="space-y-6">
      <slot name="needs" :keys="bands.needs" :acts="bands.acts">
        <HomeStacks :organization-id="organizationId" />
      </slot>
    </section>
    <!-- A role whose glance slot is empty gets the rail; the admin's glance band
         is the widget grid below the home, so DashboardPage fills it. -->
    <!-- Two roles' glances (a team member who owns: the team's ring and week, then
         the owner's) are two grids; the grids' own gap-4 between them too. -->
    <section v-if="bands.glance.length && !hideGlance" aria-label="At a glance" data-home-band="glance" class="space-y-4">
      <slot name="glance" :keys="bands.glance">
        <HomeGlanceRail />
      </slot>
    </section>
    <section aria-label="What's new" data-home-band="feed">
      <slot name="feed" :feed="bands.feed" />
    </section>
  </div>
</template>
