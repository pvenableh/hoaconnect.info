<!--
  The public site's dock (the MODERN look): the app rail's own drawing, so the
  two read as one product. The same `.lg` pill (moving light, refraction, adaptive ink), bare glyphs, names in a
  tooltip, the lens under the page you are on, and the same magnification
  (useRailMagnify). Its classes are App/Rail.vue's, styled in
  core/app/assets/css/rail.css; only the links are its own: the page's sections
  and public pages (useLandingNav), then after a hairline the avatar (the
  portal) or the login. Left, Right, Home and End move along it.
-->
<template>
  <TooltipProvider :delay-duration="120">
    <nav
      ref="railEl"
      class="app-rail app-rail--site chrome-float lg"
      :class="{ 'app-rail--magnify': magnify, 'app-rail--compact': compact }"
      :style="pillStyle"
      aria-label="Site navigation"
      @keydown="onRowKeydown"
      @pointermove="onDockMove"
      @pointerleave="onDockLeave"
    >
      <ul class="app-rail__list">
        <li v-for="(link, i) in exploreLinks" :key="`e-${i}-${link.label}`">
          <Tooltip>
            <TooltipTrigger as-child>
              <component
                :is="link.to ? NuxtLink : 'a'"
                v-bind="link.to ? { to: link.to } : { href: link.href }"
                class="app-rail__item"
                :class="{ 'app-rail__item--on': isHere(link) }"
                :style="linkStyle(`e${i}`)"
                :aria-current="isHere(link) ? 'page' : undefined"
                :data-rail-app="`e${i}`"
              >
                <span class="app-rail__chip" :style="chipStyle(`e${i}`)">
                  <Icon :name="link.icon || 'lucide:circle-dot'" class="app-rail__icon" aria-hidden="true" />
                </span>
                <span class="sr-only">{{ link.label }}</span>
              </component>
            </TooltipTrigger>
            <AppTooltipContent side="top" :side-offset="magnify ? 22 : 10" class="z-[70]">
              {{ link.label }}
            </AppTooltipContent>
          </Tooltip>
        </li>
      </ul>

      <span class="app-rail__divider" aria-hidden="true" />

      <ul class="app-rail__list app-rail__list--foot">
        <li>
          <Tooltip>
            <TooltipTrigger as-child>
              <a
                :href="user ? '/dashboard' : primaryAction.href"
                class="app-rail__item"
                :style="linkStyle('end')"
                data-rail-app="end"
              >
                <span class="app-rail__chip" :class="{ 'app-rail__chip--avatar': user }" :style="chipStyle('end')">
                  <img v-if="user" :src="avatarSrc" alt="" class="app-rail__avatar" />
                  <Icon v-else :name="primaryAction.icon" class="app-rail__icon" aria-hidden="true" />
                </span>
                <span class="sr-only">{{ endLabel }}</span>
              </a>
            </TooltipTrigger>
            <AppTooltipContent side="top" :side-offset="magnify ? 22 : 10" class="z-[70]">
              {{ endLabel }}
            </AppTooltipContent>
          </Tooltip>
        </li>
      </ul>
    </nav>
  </TooltipProvider>
</template>

<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import { onRowKeydown } from "#core/app/utils/list-keys";
import { useRailMagnify } from "#core/app/composables/useRailMagnify";
import { useGlassLight } from "#core/app/composables/useGlassLight";
import { useGlassTone } from "#core/app/composables/useGlassTone";
import { useGlassLens } from "#core/app/composables/useGlassLens";
import type { LandingNavLink } from "#core/app/composables/useLandingNav";
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { NuxtLink } from "#components";

const props = defineProps<{
  organization: any;
  slug: string;
  user?: any;
  hasAmenities?: boolean;
  hasListings?: boolean;
  hasFaq?: boolean;
}>();

const config = useRuntimeConfig();
const route = useRoute();

const { user, memberNoun, exploreLinks, primaryAction } = useLandingNav({
  organization: () => props.organization,
  slug: () => props.slug,
  user: () => props.user,
  hasAmenities: () => props.hasAmenities,
  hasListings: () => props.hasListings,
  hasFaq: () => props.hasFaq,
});

const endLabel = computed(() => (user.value ? `${memberNoun.value.singular} portal` : primaryAction.value.label));

/** The lens sits under a public page's link while you are on that page. */
const isHere = (link: LandingNavLink) => !!link.to && link.to === route.path;

// The rail's compact width: no magnification, 44px cells, the row scrolls.
const compact = ref(false);
let query: MediaQueryList | null = null;
const syncCompact = () => (compact.value = !!query?.matches);
onMounted(() => {
  if (typeof window.matchMedia !== "function") return;
  query = window.matchMedia("(max-width: 1023px)");
  syncCompact();
  query.addEventListener("change", syncCompact);
});
onBeforeUnmount(() => query?.removeEventListener("change", syncCompact));

const railEl = ref<HTMLElement | null>(null);
const { magnify, reset, onPointerMove, pillStyle, linkStyle, chipStyle } = useRailMagnify(railEl, compact);

// The app rail's own glass: the light on the rim follows the mouse or turns as
// the page scrolls, the pill wears the opposite ink over a `data-tone` photo,
// and Chromium bends the edge (plain blur while the chips magnify).
const { onLightMove, onLightLeave } = useGlassLight(railEl);
useGlassTone(railEl);
useGlassLens(railEl, { paused: () => !!pillStyle.value });
function onDockMove(e: PointerEvent) {
  onPointerMove(e);
  onLightMove(e);
}
function onDockLeave() {
  reset();
  onLightLeave();
}

const displayName = computed(() =>
  [props.user?.first_name, props.user?.last_name].filter(Boolean).join(" ") || "Resident"
);
const avatarSrc = computed(() => {
  if (props.user?.avatar) {
    const id = typeof props.user.avatar === "object" ? props.user.avatar.id : props.user.avatar;
    return assetImageUrl(config.public.directus.url, id, "thumb-sm");
  }
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName.value)}&background=00BFFF&color=ffffff`;
});
</script>
