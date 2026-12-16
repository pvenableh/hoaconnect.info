<!--
  The look switch: two icon buttons that restyle the whole marketing page in
  Modern or Classic, the same two looks a community's own site can wear.
  No words on the buttons; each has a name for a screen reader and a tooltip.
  The choice lasts for the visit only (useMarketingLook keeps it in useState).
-->
<template>
  <div
    class="inline-flex overflow-hidden border t-border"
    role="group"
    aria-label="Page look"
  >
    <button
      v-for="option in OPTIONS"
      :key="option.value"
      type="button"
      class="hit-target inline-flex items-center justify-center w-9 h-8 transition-colors"
      :class="
        look === option.value ? 'mk-on' : 't-text-secondary hover:t-text'
      "
      :aria-label="option.label"
      :title="option.title"
      :aria-pressed="look === option.value"
      @click="look = option.value"
    >
      <svg
        viewBox="0 0 20 20"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
        aria-hidden="true"
      >
        <template v-if="option.value === 'modern'">
          <rect x="5" y="2.5" width="10" height="15" />
          <path
            d="M8 6h1.5M10.5 6H12M8 9h1.5M10.5 9H12M8 12h1.5M10.5 12H12M9 17.5v-2.5h2v2.5"
          />
        </template>
        <path
          v-else
          d="M2.5 7.5 10 3l7.5 4.5zM3 17.5h14M4.5 15.5h11M5.5 8v7.5M8.5 8v7.5M11.5 8v7.5M14.5 8v7.5"
        />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
const { look } = useMarketingLook();

const OPTIONS = [
  { value: "modern", label: "Modern look", title: "Modern" },
  { value: "classic", label: "Classic look", title: "Classic" },
] as const;
</script>

<style scoped>
/* The pressed look is filled with the ink, as in the mockup: white on the
   accent cyan was 2.1:1, under the 3:1 an icon needs. */
.mk-on {
  background: var(--theme-text-primary);
  color: var(--theme-bg-primary);
}
</style>
