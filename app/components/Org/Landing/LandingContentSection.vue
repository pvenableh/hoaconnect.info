<!--
  Flexible editorial content section — the admin-authored landing block.
  Renders one `content` LandingBlock in its chosen layout, faithful to the
  1033lenox.com editorial language: optional numbered label (01 / Category),
  eyebrow, serif title, body, italic tagline, and captioned imagery / stat band
  / gallery. Purely token-driven (t-*/landing-* + --theme-* vars) so the classic
  and modern themes both render correctly. Uses `.reveal` for the page's shared
  scroll-in.
-->
<template>
  <!-- `continues` makes this block read as part of the section above: same band,
       no top border, no top padding, and no number of its own. -->
  <section
    :id="block.id"
    class="landing-section section px-6 lg:px-16"
    :class="[
      alt ? 't-bg-alt' : 't-bg',
      continues ? 'pb-24 lg:pb-32' : 'py-24 lg:py-32 border-t t-border',
    ]"
  >
    <div class="max-w-6xl mx-auto">
      <div :class="fullWidth ? '' : 'grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-8 lg:gap-16'">
        <!-- Numbered label column (1033 style) — sticks beside the long copy column
             on desktop as you scroll. Empty spacer keeps copy aligned when absent. -->
        <div v-if="!fullWidth && showsLabel" class="landing-num-label reveal flex flex-col gap-2">
          <span v-if="numberText" class="page-section__number t-heading text-sm lg:text-[26px] lg:leading-6 t-text-accent">
            {{ numberText }}
          </span>
          <span v-if="block.category" class="landing-label">
            {{ block.category }}
          </span>
        </div>
        <!-- The spacer stays even when continuing, so the copy column keeps its
             alignment with the numbered section it belongs to. -->
        <div v-else-if="!fullWidth" class="hidden lg:block" />

        <!-- Full-width: the label sits inline above the content instead of a side column. -->
        <div v-if="fullWidth && showsLabel" class="reveal flex items-center gap-3 mb-6">
          <span v-if="numberText" class="page-section__number t-heading text-[26px] leading-6 t-text-accent">
            {{ numberText }}
          </span>
          <span v-if="block.category" class="landing-label">
            {{ block.category }}
          </span>
        </div>

        <div class="content-main min-w-0 overflow-x-clip" :class="listOnly ? 'max-w-2xl' : ''">
          <!-- ============ TEXT + IMAGE (side by side, order flips) ============
               When the section has no image, the copy + features span the full
               width instead of leaving an empty media column. -->
          <div
            v-if="layout === 'text-image' || layout === 'image-text'"
            :class="images[0] ? ['grid grid-cols-1 gap-8 lg:gap-12 items-start', besideCols] : ''"
          >
            <div :class="images[0] && layout === 'image-text' ? 'lg:order-2' : ''">
              <component :is="CopyBlock" />
              <component :is="Lists" />
              <component :is="Closer" />
            </div>
            <div v-if="images[0]" :class="layout === 'image-text' ? 'lg:order-1' : ''">
              <div
                class="reveal aspect-[3/4] sm:aspect-[4/3] flex items-end justify-start rounded-sm bg-black/30 bg-blend-darken bg-no-repeat"
                :class="[
                  listBeside ? 'lg:aspect-video' : 'lg:aspect-[3/4]',
                  images[0].fit === 'contain' ? 'bg-contain bg-center' : 'bg-cover bg-center',
                ]"
                :style="bgStyle(images[0])"
              >
                <div v-if="images[0].caption_title || images[0].caption_body" class="w-full text-left p-6">
                  <p v-if="images[0].caption_title" class="text-sm text-white font-medium mb-2 uppercase tracking-wide">
                    {{ images[0].caption_title }}
                  </p>
                  <p v-if="images[0].caption_body" class="text-xs text-white/80 leading-relaxed">
                    {{ images[0].caption_body }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <!-- ============ IMAGE BELOW (copy, then one wide image) ============
               The Location shape: the picture spans the copy column underneath
               the text rather than sitting beside it, so it can be wide instead
               of cropped tall. -->
          <template v-else-if="layout === 'image-below'">
            <component :is="CopyBlock" />
            <div
              v-if="images[0]"
              class="reveal flex items-end justify-start my-8 rounded-sm bg-black/30 bg-blend-darken bg-no-repeat"
              :class="[
                aspectClass(images[0]),
                images[0].fit === 'contain' ? 'bg-contain bg-center' : 'bg-cover bg-center',
              ]"
              :style="bgStyle(images[0])"
            >
              <div v-if="images[0].caption_title || images[0].caption_body" class="text-left p-6">
                <p v-if="images[0].caption_title" class="text-sm text-white font-medium mb-2 uppercase tracking-wide">
                  {{ images[0].caption_title }}
                </p>
                <p v-if="images[0].caption_body" class="text-xs text-white/80 leading-relaxed max-w-md">
                  {{ images[0].caption_body }}
                </p>
              </div>
            </div>
            <component :is="Lists" />
            <component :is="Closer" />
          </template>

          <!-- ===================== IMAGE GRID ===================== -->
          <template v-else-if="layout === 'image-grid'">
            <component :is="CopyBlock" />
            <div v-if="images.length" class="grid grid-cols-1 md:grid-cols-2 gap-6 my-8">
              <div
                v-for="(img, i) in images"
                :key="i"
                class="reveal aspect-[4/3] flex items-end justify-start rounded-sm bg-black/30 bg-blend-darken bg-no-repeat"
                :class="[
                  img.fit === 'contain' ? 'bg-contain bg-center' : 'bg-cover bg-center',
                  images.length === 3 && i === 0 ? 'md:col-span-2' : '',
                ]"
                :style="bgStyle(img)"
              >
                <div v-if="img.caption_title || img.caption_body" class="text-left p-6">
                  <p v-if="img.caption_title" class="text-sm text-white font-medium mb-2 uppercase tracking-wide">
                    {{ img.caption_title }}
                  </p>
                  <p v-if="img.caption_body" class="text-xs text-white/80 leading-relaxed">{{ img.caption_body }}</p>
                </div>
              </div>
            </div>
            <component :is="Lists" />
            <component :is="Closer" />
          </template>

          <!-- ===================== STAT BAND ===================== -->
          <template v-else-if="layout === 'stats'">
            <component :is="CopyBlock" />
            <div class="page-stats grid grid-cols-2 gap-8 py-12 my-8 border-y t-border-divider" :class="statColumns">
              <div v-for="(s, i) in stats" :key="i" class="reveal text-center">
                <span v-if="s.icon" class="landing-icon-disc mx-auto mb-2 t-text-accent-tertiary"><Icon :name="s.icon" class="w-6 h-6" /></span>
                <span class="page-stat__value t-heading text-5xl font-light leading-none block t-text" :data-count="statNum(s.value)">{{ s.value }}</span>
                <span v-if="s.unit" class="text-xs tracking-wide uppercase t-text-accent-tertiary block mb-1">{{ s.unit }}</span>
                <span class="text-sm t-text-tertiary block">{{ s.label }}</span>
              </div>
            </div>
            <component :is="Lists" />
            <component :is="Closer" />
          </template>

          <!-- ===================== GALLERY ===================== -->
          <template v-else-if="layout === 'gallery'">
            <component :is="CopyBlock" />
            <!-- Mobile: 2-col grid -->
            <div class="grid grid-cols-2 gap-4 md:hidden my-8">
              <div
                v-for="(img, i) in images"
                :key="i"
                class="reveal aspect-square rounded-sm bg-cover bg-center bg-no-repeat"
                :style="bgStyle(img)"
              />
            </div>
            <!-- Desktop: continuous marquee (duplicated track) -->
            <div v-if="images.length" class="hidden md:block overflow-hidden my-8 landing-marquee">
              <div class="landing-marquee__track" :style="{ '--count': images.length }">
                <div
                  v-for="(img, i) in galleryLoop"
                  :key="i"
                  class="landing-marquee__item rounded-sm bg-cover bg-center bg-no-repeat shrink-0"
                  :style="bgStyle(img)"
                >
                  <div v-if="img.caption_title" class="h-full flex items-end p-4">
                    <span class="text-xs text-white font-medium uppercase tracking-wide">{{ img.caption_title }}</span>
                  </div>
                </div>
              </div>
            </div>
            <component :is="Lists" />
            <component :is="Closer" />
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { h } from "vue";
import { resolvedListColumns } from "#core/shared/utils/landing";
import PageLinks from "~/components/PageBlocks/Links.vue";
import LandingFeatureGrid from "./LandingFeatureGrid.vue";

const props = defineProps({
  block: { type: Object, required: true },
  alt: { type: Boolean, default: false },
  /** Render inside the section above instead of opening a new one. */
  continues: { type: Boolean, default: false },
  /** The number to draw, worked out from the section's place on the page
   *  (`narrativeSections`); "" draws none. Left out (a community page), the
   *  block's own `number_label` is drawn. */
  number: { type: String, default: undefined },
  /** The URL for an image's file id. Default: the public Directus asset. A page's
   *  images are record files, served by the asset proxy or the public page-file route. */
  imageUrl: { type: Function, default: null },
});

const config = useRuntimeConfig();

const layout = computed(() => props.block?.layout || "text-image");
const images = computed(() => (Array.isArray(props.block?.images) ? props.block.images.filter((i) => i?.file) : []));
const stats = computed(() => (Array.isArray(props.block?.stats) ? props.block.stats : []));
// As many columns as stats, up to six, so a row of four fills its width.
const STAT_COLUMNS = { 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5", 6: "sm:grid-cols-3 lg:grid-cols-6" };
const statColumns = computed(() => STAT_COLUMNS[Math.min(stats.value.length, 6)] ?? "");
/** The section's lists. A block saved before `lists` existed carries one in its `feature*` fields. */
const lists = computed(() => {
  const b = props.block || {};
  const all = Array.isArray(b.lists)
    ? b.lists
    : [{ look: b.feature_style || "list", items: b.features || [], columns: b.feature_columns }];
  return all.filter((l) => l?.items?.some((f) => f?.text || f?.title));
});
const fullWidth = computed(() => props.block?.full_width === true);

// Written out rather than interpolated: Tailwind scans source text, so
// `aspect-[${x}]` would be purged and the frame would collapse to zero height.
const ASPECTS = {
  "21/12": "aspect-[21/12]",
  "16/9": "aspect-video",
  "4/3": "aspect-[4/3]",
  "1/1": "aspect-square",
  "3/4": "aspect-[3/4]",
};
const aspectClass = (img) => ASPECTS[img?.aspect] || "aspect-[21/12]";
const numberText = computed(() => props.number ?? props.block?.number_label ?? "");
/** A number or category is drawn. A continuing block draws none: it belongs to the label above. */
const showsLabel = computed(() => !props.continues && !!(numberText.value || props.block?.category));
const besidePhoto = computed(() => /^(text-image|image-text)$/.test(layout.value) && !!images.value[0]);
/** A list beside a photo: the photo goes wide and starts level with the title. */
const listBeside = computed(() => besidePhoto.value && lists.value.length > 0);
/** The list keeps a third of the width, never under 17rem, and the photo takes the
 *  rest. (The reference's own text column ends up at 216px by accident: its photo
 *  stretches to the row's height and pushes out the `1fr` beside it.) */
const besideCols = computed(() => {
  if (!listBeside.value) return "lg:grid-cols-2";
  return layout.value === "image-text"
    ? "lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]"
    : "lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]";
});
/** Hairline rows beside a photo already end on a line, so the tagline drops its own. */
const taglinePlain = computed(() => listBeside.value && lists.value.at(-1)?.look === "list");
/** A title and a plain list, nothing else: a narrow column reads better than a full one. */
const listOnly = computed(
  () =>
    lists.value.length > 0 &&
    lists.value.every((l) => ["list", "bullets"].includes(l.look)) &&
    !props.block?.body &&
    !images.value.length &&
    !(layout.value === "stats" && stats.value.length)
);

// Loop the gallery images so the marquee scrolls seamlessly (duplicate once).
const galleryLoop = computed(() => [...images.value, ...images.value]);

// Only pure-integer stat values count up (skip ZIPs-with-letters, "24/7", "4.5",
// etc., which should render verbatim). The count-up itself runs in PublicLanding.
const statNum = (v) => (/^\d+$/.test(String(v ?? "").trim()) ? String(v).trim() : undefined);

// Request the full image resized (no preset padding) so the CSS bg-cover slots
// crop it cleanly to each block's aspect; format/quality keep payloads small.
// (Verified the prod Directus allows custom transform params, not just presets.)
const imgUrl = (id) =>
  props.imageUrl ? props.imageUrl(id) : `${config.public.directus.url}/assets/${id}?width=1400&quality=80&format=webp`;
const bgStyle = (img) => (img?.file ? { backgroundImage: `url('${imgUrl(img.file)}')` } : {});

// Shared copy sub-block (title, eyebrow, body). Render-function so the same
// markup is reused across layouts. Under a number or category the eyebrow reads
// as the title's subtitle and sits below it; with neither it sits above. The
// tagline is rendered separately by each layout (in the copy column for
// text/image, after the media otherwise).
const CopyBlock = () => {
  const { eyebrow, title } = props.block;
  const below = showsLabel.value && !!title;
  const subtitle = eyebrow
    ? h("p", { class: ["section-subtitle landing-subtitle reveal", below ? "mb-8" : "mb-4"] }, eyebrow)
    : null;
  return h("div", [
    below ? null : subtitle,
    title
      ? h("h2", { class: ["section-title landing-title reveal", below && subtitle ? "mb-4" : "mb-8"] }, title)
      : null,
    below ? subtitle : null,
    props.block.body
      ? h(
          "p",
          { class: "section-body text-[1.0625rem] leading-relaxed t-text-secondary mb-8 whitespace-pre-line reveal" },
          props.block.body
        )
      : null,
  ]);
};

/** Every list in the section, in order. Without a photo the copy has the whole
 *  width, so the layout no longer holds the columns to one. */
const Lists = () =>
  lists.value.map((list, i) =>
    h(LandingFeatureGrid, {
      key: i,
      list,
      columns: resolvedListColumns(list, besidePhoto.value ? layout.value : null),
    })
  );

/**
 * How a section signs off: an optional tinted callout, then the optional italic
 * tagline. Every layout branch ended with the same tagline markup copy-pasted
 * five times, so the callout is added once here rather than five more times.
 */
const Closer = () => {
  const co = props.block.callout;
  const hasCallout = !!(co && (co.eyebrow || co.body));
  return h("div", { class: "contents" }, [
    hasCallout
      ? h("div", { class: "reveal landing-panel p-6 my-8" }, [
          co.eyebrow
            ? h("p", { class: "landing-subtitle mb-4" }, co.eyebrow)
            : null,
          co.body
            ? h(
                "p",
                { class: "text-[0.9375rem] t-text-secondary leading-relaxed whitespace-pre-line" },
                co.body
              )
            : null,
        ])
      : null,
    props.block.links?.length ? h(PageLinks, { links: props.block.links, class: "my-8" }) : null,
    props.block.tagline
      ? h(
          "p",
          { class: ["section-tagline landing-tagline reveal", taglinePlain.value ? "landing-tagline--plain" : ""] },
          props.block.tagline
        )
      : null,
  ]);
};
</script>

<style scoped>
/* Dependency-free lifestyle marquee (replaces 1033's bespoke Marquee component). */
.landing-marquee__track {
  display: flex;
  gap: 0.5rem;
  width: max-content;
  animation: landing-marquee-scroll calc(var(--count, 4) * 6s) linear infinite;
}
.landing-marquee:hover .landing-marquee__track {
  animation-play-state: paused;
}
.landing-marquee__item {
  width: 280px;
  height: 280px;
  background-color: rgba(0, 0, 0, 0.25);
  background-blend-mode: darken;
}
@keyframes landing-marquee-scroll {
  from {
    transform: translateX(0);
  }
  to {
    /* Scroll exactly half (one full set of the duplicated track). */
    transform: translateX(-50%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .landing-marquee__track {
    animation: none;
    overflow-x: auto;
  }
}
</style>
