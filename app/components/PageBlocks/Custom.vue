<!--
  A page's custom section (core/shared/pages/custom.ts): a section HOA Connect
  built in code for one community. The block stores only its key; the component
  is fetched when the page is opened, and drawn only for a community the
  section lists. It draws its own band (PageBlocksSection) in the site theme. Anything else (a key from another community, a section that
  failed to load) draws nothing.
-->
<script setup lang="ts">
import type { PageCustomBlock } from "#core/shared/pages/blocks";
import { customSectionFor, type CustomSectionKey } from "#core/shared/pages/custom";
import { CUSTOM_SECTION_COMPONENTS } from "~/custom";

const props = defineProps<{
  block: PageCustomBlock;
  imageUrl: (id: string, width?: number) => string;
  /** The band this section falls in, as for a written block. */
  alt?: boolean;
  continues?: boolean;
}>();

const route = useRoute();
const section = computed(() => customSectionFor(props.block.key, String(route.params.slug ?? "")));
const component = computed(() =>
  section.value ? defineAsyncComponent(CUSTOM_SECTION_COMPONENTS[props.block.key as CustomSectionKey]) : null,
);
</script>

<template>
  <div v-if="component" :data-page-block="block.id" data-page-block-type="custom" :data-custom-section="block.key">
    <component :is="component" :image-url="imageUrl" :alt="alt" :continues="continues" />
  </div>
</template>
