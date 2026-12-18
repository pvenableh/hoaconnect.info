<!--
  "For every resident": HOA Connect's own section at the bottom of every public
  site, above the footer (docs/plan-public-site-residents.md §3). The features
  the community has on, as tiles that are not links, one way in, and the
  "powered by" credit, said here once instead of in the footer. Not a block: not
  in the builder's list, not movable, no section number. The parent decides
  whether it draws (residentsSectionDraws); a member never sees it.
-->
<script setup lang="ts">
import { residentFeatures, residentsCopy, residentsAction } from "#core/shared/landing/resident-features";

const props = defineProps<{
  organization: any;
  slug: string;
  /** Signed in (and not a member here, or the section would not draw). */
  signedIn?: boolean;
}>();

const tiles = computed(() => residentFeatures(props.organization));
const copy = computed(() => residentsCopy(props.organization));
const action = computed(() => residentsAction(props.organization, props.slug, { signedIn: !!props.signedIn }));
</script>

<template>
  <PageBlocksSection
    v-if="tiles.length"
    id="residents"
    class="landing-residents"
    alt
    reveal
    :head="{ category: copy.label, title: copy.title, body: copy.line }"
    data-testid="landing-residents"
  >
    <ul class="landing-residents__grid" role="list">
      <li v-for="f in tiles" :key="f.key" class="reveal landing-tile landing-residents__tile" :data-feature="f.key">
        <Icon :name="f.icon" class="landing-residents__icon" aria-hidden="true" />
        <p class="landing-residents__name">{{ f.name }}</p>
        <p class="landing-residents__line">{{ f.line }}</p>
      </li>
    </ul>
    <div class="reveal landing-residents__foot">
      <NuxtLink :to="action.to" class="landing-btn" data-testid="landing-residents-action">{{ action.label }}</NuxtLink>
      <p class="landing-residents__powered">powered by <strong>HOA Connect</strong></p>
    </div>
  </PageBlocksSection>
</template>
