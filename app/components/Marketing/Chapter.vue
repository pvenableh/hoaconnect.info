<!--
  One chapter of the page: a left column (eyebrow, headline, paragraph and a
  large quiet numeral) that stays put on desktop while the right column, the
  screen and then the proof list, scrolls past. Under 821px nothing is sticky
  and the numeral is hidden. The screen drifts a few pixels with the scroll (useMarketingMotion). `flip` puts the copy
  on the right. The screen goes in the default slot.
-->
<template>
  <section :id="copy.id" class="mk-chapter border-t t-border t-bg">
    <div class="mk-grid max-w-6xl mx-auto px-4 sm:px-6" :class="{ 'mk-flip': flip }">
      <div class="mk-copy">
        <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
          {{ copy.eyebrow }}
        </p>
        <h2
          class="t-heading font-light tracking-tight leading-[1.1] mt-4 mb-5 text-[clamp(2rem,4.6vw,3.4rem)]"
        >
          {{ copy.headline }}
        </h2>
        <p class="t-body t-text-secondary max-w-[460px]">
          {{ copy.paragraph }}
        </p>
        <p class="mk-numeral t-heading text-9xl" aria-hidden="true">
          {{ copy.number }}
        </p>
      </div>
      <div class="mk-side">
        <MarketingPhoto
          v-if="photo?.src"
          :src="photo.src"
          :width="photo.width!"
          :height="photo.height!"
          :alt="photo.alt!"
          :caption="photo.caption"
          frame-height="clamp(220px, 36vh, 380px)"
        />
        <div data-mk-drift="14"><slot /></div>
        <ul class="border-t t-border list-none p-0 m-0">
          <li
            v-for="item in copy.proof"
            :key="item.title"
            class="py-3 border-b t-border text-sm t-text-secondary"
          >
            <strong class="font-semibold t-text">{{ item.title }}</strong>
            {{ item.text }}
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type {
  MarketingChapterCopy,
  MarketingPhotoCopy,
} from "~/config/marketing-copy";

withDefaults(
  defineProps<{
    copy: MarketingChapterCopy;
    /** Put the copy column on the right at desktop width. */
    flip?: boolean;
    /** Optional photograph above the screen. Unused for now. */
    photo?: MarketingPhotoCopy;
  }>(),
  { flip: false, photo: undefined }
);
</script>

<style scoped>
.mk-chapter {
  padding: 80px 0;
}
.mk-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 32px;
}
.mk-side {
  display: flex;
  flex-direction: column;
  gap: 28px;
  min-width: 0;
}
.mk-numeral {
  display: none;
}
@media (min-width: 821px) {
  .mk-chapter {
    padding: 96px 0;
  }
  .mk-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 56px;
    align-items: start;
  }
  .mk-flip .mk-copy {
    order: 2;
  }
  .mk-copy {
    position: sticky;
    top: 110px;
  }
  .mk-numeral {
    display: block;
    margin-top: 28px;
    line-height: 1;
    color: var(--theme-border-secondary);
  }
}
</style>
