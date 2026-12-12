<script setup lang="ts">
/**
 * The presentation viewer (docs/spec-meeting-presentations.md): one slide per
 * view, contained on a dark stage, outside the app shell.
 *
 *   /{org-slug}/presentations/{id}?slide=n
 *
 * Whoever works meetings opens any deck of the community; a member opens one
 * they may view (the route decides, and answers 404 otherwise). Keys: ← → and
 * Space move, Home / End jump, F is full screen, Esc leaves it, R reveals a
 * poll slide's counts (whoever works meetings; never stored). `?present=1`
 * (the Present button) asks for full screen on arrival.
 */
import { Swiper, SwiperSlide } from "swiper/vue";
import { A11y } from "swiper/modules";
import type { Swiper as SwiperInstance } from "swiper";
import "swiper/css";
import { SLIDE_KINDS, isSlideKind } from "#core/shared/presentations/slides";
import {
  slideImageUrl,
  slideImageWidth,
  slideIndexFromQuery,
  slideLoading,
  slideQueryFor,
  viewerKeyAction,
  viewerTarget,
  type ViewerAction,
} from "#core/shared/presentations/viewer";

definePageMeta({
  layout: false,
  middleware: ["auth", "subscription"],
});

interface ViewerSlide {
  id: string;
  kind: string;
  file: string | null;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  live_ref?: string | null;
}

const route = useRoute();
const router = useRouter();
const { buildOrgPath } = useOrgNavigation();
const presentationId = computed(() => String(route.params.id || ""));

const { selectedOrgId } = await useSelectedOrg();

const { data, status, error } = useAsyncData(
  `presentation-view-${presentationId.value}`,
  async () => {
    if (!selectedOrgId.value) return null;
    return await $fetch<{ presentation: { id: string; title: string }; slides: ViewerSlide[]; canWork?: boolean }>(`/api/org/presentations/${presentationId.value}`, {
      query: { orgId: selectedOrgId.value },
    });
  },
  { watch: [selectedOrgId], server: false }
);
const slides = computed(() => data.value?.slides ?? []);
const title = computed(() => data.value?.presentation.title ?? "Presentation");
const loading = computed(() => status.value === "pending" || status.value === "idle" || (!data.value && !error.value && !selectedOrgId.value));

useHead({ title });

// ---- Where we are ----
const active = ref(0);
let swiper: SwiperInstance | null = null;

function onSwiper(instance: SwiperInstance) {
  swiper = instance;
}
function onSlideChange(instance: SwiperInstance) {
  active.value = instance.activeIndex;
}
// ---- Poll slides: counts hidden in the room until the presenter reveals them ----
const canWork = computed(() => data.value?.canWork === true);
const revealed = ref(new Set<string>());
function reveal(slideId: string) {
  if (revealed.value.has(slideId)) return;
  revealed.value = new Set([...revealed.value, slideId]);
}

function go(action: ViewerAction) {
  if (action === "fullscreen") return toggleFullscreen();
  if (action === "reveal") {
    const slide = slides.value[active.value];
    if (slide?.kind === "poll" && canWork.value) reveal(slide.id);
    return;
  }
  const to = viewerTarget(action, active.value, slides.value.length);
  if (to !== active.value) swiper?.slideTo(to);
}

// `?slide=n` opens at a slide, and follows as you move (no history entry per slide).
const initialSlide = computed(() => slideIndexFromQuery(route.query.slide, slides.value.length));
watch(
  slides,
  (list) => {
    if (list.length) active.value = initialSlide.value;
  },
  { immediate: true }
);
watch(active, (index) => {
  const slide = slideQueryFor(index);
  const current = Array.isArray(route.query.slide) ? route.query.slide[0] : route.query.slide;
  if ((current ?? undefined) === slide) return;
  const query = { ...route.query };
  if (slide) query.slide = slide;
  else delete query.slide;
  delete query.present;
  router.replace({ query });
});

// ---- Motion, size, full screen ----
const reducedMotion = ref(false);
const imageWidth = ref(1280);
const stage = ref<HTMLElement | null>(null);
const canFullscreen = ref(false);
const isFullscreen = ref(false);

async function toggleFullscreen() {
  if (!canFullscreen.value) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.value?.requestFullscreen();
  } catch {
    // The browser refused (no user gesture): the button and F still work.
  }
}
function onFullscreenChange() {
  isFullscreen.value = !!document.fullscreenElement;
}
function onKeydown(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null;
  // Space and Enter on a focused control are that control's.
  if (target?.closest("button, a, input, textarea, select") && (e.key === " " || e.key === "Enter")) return;
  const action = viewerKeyAction(e);
  if (!action) return;
  e.preventDefault();
  go(action);
}

onMounted(() => {
  reducedMotion.value = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  imageWidth.value = slideImageWidth(window.innerWidth, window.devicePixelRatio);
  canFullscreen.value = !!document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", onFullscreenChange);
  window.addEventListener("keydown", onKeydown);
  // Present: the click that brought us here is still a user gesture.
  if (route.query.present === "1") void toggleFullscreen();
});
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  window.removeEventListener("keydown", onKeydown);
});

function close() {
  if (window.history.state?.back) router.back();
  else void navigateTo(buildOrgPath("/meetings"));
}

const kindLabel = (kind: string) => (isSlideKind(kind) ? SLIDE_KINDS[kind].label : "Slide");
const kindIcon = (kind: string) => (isSlideKind(kind) ? SLIDE_KINDS[kind].icon : "lucide:square");
</script>

<template>
  <main ref="stage" class="viewer" :class="{ 'viewer--full': isFullscreen }">
    <!-- allow-page-h1: the full-screen presenter (layout: false) names the deck for screen readers only -->
    <h1 class="sr-only">{{ title }}</h1>

    <div v-if="loading" class="viewer__state">
      <span class="spinner-ios" role="status" aria-label="Loading presentation" />
    </div>

    <div v-else-if="error || !data" class="viewer__state">
      <Icon name="lucide:presentation" class="size-10" aria-hidden="true" />
      <p class="viewer__heading">This presentation isn't available</p>
      <p class="viewer__muted">It may not be published yet, or its meeting hasn't started.</p>
      <AppButton variant="outline" class="viewer__btn viewer__btn--outline" @click="close">Back</AppButton>
    </div>

    <div v-else-if="!slides.length" class="viewer__state">
      <Icon name="lucide:images" class="size-10" aria-hidden="true" />
      <p class="viewer__heading">{{ title }}</p>
      <p class="viewer__muted">This presentation has no slides yet.</p>
      <AppButton variant="outline" class="viewer__btn viewer__btn--outline" @click="close">Back</AppButton>
    </div>

    <template v-else>
      <Swiper
        :modules="[A11y]"
        :slides-per-view="1"
        :space-between="0"
        :initial-slide="initialSlide"
        :speed="reducedMotion ? 0 : 320"
        class="viewer__swiper"
        @swiper="onSwiper"
        @slide-change="onSlideChange"
      >
        <SwiperSlide v-for="(slide, i) in slides" :key="slide.id" class="viewer__slide">
          <img
            v-if="slide.kind === 'image' && slide.file"
            :src="slideImageUrl(slide.file, imageWidth)"
            :alt="slide.alt_text || `Slide ${i + 1}`"
            :width="slide.width || undefined"
            :height="slide.height || undefined"
            :loading="slideLoading(i, active)"
            :fetchpriority="i === active ? 'high' : undefined"
            decoding="async"
            draggable="false"
            class="viewer__img"
          />
          <PresentationsPollSlide
            v-else-if="slide.kind === 'poll'"
            :presentation-id="presentationId"
            :slide-id="slide.id"
            :org-id="selectedOrgId"
            :active="i === active"
            :revealed="revealed.has(slide.id)"
            @reveal="reveal(slide.id)"
          />
          <div v-else class="viewer__state">
            <Icon :name="kindIcon(slide.kind)" class="size-10" aria-hidden="true" />
            <p class="viewer__muted">{{ slide.kind === "image" ? "This slide's image is not available" : `${kindLabel(slide.kind)} slide` }}</p>
          </div>
        </SwiperSlide>
      </Swiper>

      <div class="viewer__bar viewer__bar--top">
        <AppButton variant="ghost" size="icon" class="viewer__btn" aria-label="Close presentation" @click="close">
          <Icon name="lucide:x" class="size-5" />
        </AppButton>
        <p class="viewer__title">{{ title }}</p>
        <AppButton
          v-if="canFullscreen"
          variant="ghost"
          size="icon"
          class="viewer__btn"
          :aria-label="isFullscreen ? 'Leave full screen' : 'Full screen'"
          :aria-pressed="isFullscreen"
          @click="toggleFullscreen"
        >
          <Icon :name="isFullscreen ? 'lucide:minimize' : 'lucide:maximize'" class="size-5" />
        </AppButton>
      </div>

      <div class="viewer__bar viewer__bar--bottom">
        <AppButton variant="ghost" size="icon" class="viewer__btn" aria-label="Previous slide" :disabled="active === 0" @click="go('prev')">
          <Icon name="lucide:chevron-left" class="size-6" />
        </AppButton>
        <p class="viewer__counter" aria-live="polite" aria-atomic="true">
          <span class="sr-only">Slide </span>{{ active + 1 }}<span aria-hidden="true"> / </span><span class="sr-only"> of </span>{{ slides.length }}
        </p>
        <AppButton variant="ghost" size="icon" class="viewer__btn" aria-label="Next slide" :disabled="active === slides.length - 1" @click="go('next')">
          <Icon name="lucide:chevron-right" class="size-6" />
        </AppButton>
      </div>
    </template>
  </main>
</template>

<style scoped>
/*
 * The stage is black with white controls whatever the community's theme: it is
 * a projector screen, not a page of the workspace, so it takes no theme token.
 */
.viewer {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: black;
  color: white;
  color-scheme: dark;
}
.viewer__swiper {
  width: 100%;
  height: 100%;
}
.viewer__slide {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 3.5rem 0;
}
.viewer--full .viewer__slide {
  padding: 0;
}
.viewer__img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
}
.viewer__state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 1.5rem;
  text-align: center;
}
.viewer__heading {
  font-size: 1.125rem;
  font-weight: 600;
  color: white;
}
.viewer__muted {
  color: color-mix(in srgb, white 70%, transparent);
}
.viewer__bar {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem max(0.75rem, env(safe-area-inset-left)) 0.5rem max(0.75rem, env(safe-area-inset-right));
  transition: opacity 0.2s ease;
}
.viewer__bar--top {
  top: 0;
  padding-top: max(0.5rem, env(safe-area-inset-top));
}
.viewer__bar--bottom {
  bottom: 0;
  justify-content: center;
  padding-bottom: max(0.5rem, env(safe-area-inset-bottom));
}
/*
 * In full screen, with a mouse, the bars step back until the pointer or the
 * keyboard reaches for them. On touch there is no hover, so they stay.
 */
@media (hover: hover) and (pointer: fine) {
  .viewer--full .viewer__bar {
    opacity: 0;
  }
  .viewer--full .viewer__bar:hover {
    opacity: 1;
    background: color-mix(in srgb, black 55%, transparent);
  }
}
.viewer--full .viewer__bar:focus-within {
  opacity: 1;
  background: color-mix(in srgb, black 55%, transparent);
}
.viewer__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  color: color-mix(in srgb, white 80%, transparent);
}
.viewer__counter {
  min-width: 4.5rem;
  text-align: center;
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
}
.viewer__btn {
  color: white;
  /* A remote in one hand, or a thumb on a phone: a full-size target. */
  min-width: 2.75rem;
  min-height: 2.75rem;
}
.viewer__btn:hover:not(:disabled) {
  color: white;
  background: color-mix(in srgb, white 14%, transparent);
}
.viewer__btn:focus-visible {
  outline: 2px solid white;
  outline-offset: 2px;
}
.viewer__btn--outline {
  background: transparent;
  border-color: color-mix(in srgb, white 45%, transparent);
}
@media (prefers-reduced-motion: reduce) {
  .viewer__bar {
    transition: none;
  }
}
</style>
