<script setup lang="ts">
// The app bar at every width: Earnest's floating dock pill, fixed at the bottom
// centre. One icon chip per app with its name in a tooltip; Setup sits last,
// after a hairline. Below 1024px (`compact`) it holds the phone's app slots,
// Messages and More: a tap on an app with several pages asks for its page list
// instead of navigating. At every width the pill's height plus its offset goes
// into --app-dock-h (0 while it is away), so pages, toasts and bars stop above
// it. Presentational: useCalmShell supplies the
// items. Left and Right move along the pill; Home and End jump.
//
// Dock magnification (ported from Earnest's App/Rail.vue): with a mouse, on the
// wide rail, the chips near the pointer grow (peak 1.65× within 160px) and
// their neighbours step aside. Off for touch, and under reduced motion. Only the
// chip scales; the link (the hit target) slides with it at its own size, so no
// target shrinks below --target-min.
import type { RailItem } from "#core/shared/nav/shell";
import type { NavAppId } from "#core/shared/nav/registry";
import { onRowKeydown } from "#core/app/utils/list-keys";
import { useRailMagnify } from "#core/app/composables/useRailMagnify";
import { useGlassLight } from "#core/app/composables/useGlassLight";
import { useGlassTone } from "#core/app/composables/useGlassTone";
import { useGlassLens } from "#core/app/composables/useGlassLens";
import { useSlidingThumb } from "#core/app/composables/useSlidingThumb";
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const props = defineProps<{
  items: RailItem[];
  activeId?: NavAppId | null;
  /** Slid off the bottom edge (Messages). Out of the tab order too. */
  away?: boolean;
  /** Below 1024px: no magnification, apps open their page lists, More. */
  compact?: boolean;
  /** There are apps behind More (compact). */
  hasMore?: boolean;
  /** The open page belongs to one of them. */
  moreActive?: boolean;
  moreBadge?: number;
  /** Apps with more than one page: tapping one opens its list (compact). */
  listed?: NavAppId[];
}>();
const emit = defineEmits<{ select: [id: NavAppId]; open: [id: NavAppId]; more: [] }>();

const main = computed(() => props.items.filter((i) => !i.foot));
const foot = computed(() => props.items.filter((i) => i.foot));
const groups = computed(() => {
  const all = [main.value, foot.value].filter((g) => g.length);
  // Nothing but More to show: still a list to put it in.
  return all.length || !props.compact || !props.hasMore ? all : [[]];
});
const count = (n: number) => (n > 99 ? "99+" : n);

// Pages, toasts and bars stop above the pill: its height and its 0.75rem.
const railEl = ref<HTMLElement | null>(null);
const dockEl = computed(() => (props.away ? null : railEl.value));
useChromeHeight(dockEl, "--app-dock-h", 0.75);

// A one-page app is just a link: no one-item sheet. Messages is never listed.
const opensList = (id: NavAppId) => !!props.compact && id !== "messages" && !!props.listed?.includes(id);
function onTap(event: MouseEvent, id: NavAppId) {
  if (!opensList(id) || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  emit("open", id);
}

// ── The lens: one capsule that slides to the open app and stretches on the way
// (useSlidingThumb). Every cell is indexed in reading order: the apps, with
// More after the first group when it is there. Not where the chips magnify: there
// the open app's chip is the capsule itself.
const cells = computed(() => {
  const out: string[] = [];
  groups.value.forEach((group, g) => {
    for (const item of group) out.push(item.id);
    if (props.compact && props.hasMore && g === 0) out.push("more");
  });
  return out;
});
const lensIndex = computed(() => {
  const byApp = props.activeId ? cells.value.indexOf(props.activeId) : -1;
  if (byApp >= 0) return byApp;
  return props.moreActive ? cells.value.indexOf("more") : -1;
});
const {
  trackEl: lensTrack,
  setItemRef: setCellRef,
  thumbStyle: lensStyle,
  measure: measureLens,
} = useSlidingThumb(lensIndex, { watchSource: () => [cells.value.join(), props.compact] });
function setNav(el: unknown) {
  const node = el instanceof HTMLElement ? el : null;
  railEl.value = node;
  lensTrack.value = node;
}
// The pill's padding eases (a hover ending, the window narrowing) and moves the
// cells without resizing any, so nothing else tells the lens to look again.
function onRailSettled(e: TransitionEvent) {
  if (e.propertyName.startsWith("padding")) measureLens();
}
const cellIndex = (id: string) => cells.value.indexOf(id);

// ── Magnification: shared with the public site's dock (useRailMagnify) ──────
const { magnify, reset, onPointerMove, pillStyle, linkStyle, chipStyle } = useRailMagnify(
  railEl,
  () => !!props.compact,
  38, // --_chip in rail.css
);
// ── The light on the glass's rim follows the mouse (useGlassLight) ──────────
const { onLightMove, onLightLeave } = useGlassLight(railEl);
// Over a photo the pill wears the opposite ink (useGlassTone, P4).
useGlassTone(railEl);
// Edge refraction (Chromium, Full glass); plain blur while the chips magnify,
// since the pill resizes every frame (P9).
useGlassLens(railEl, { paused: () => !!pillStyle.value });
function onRailMove(e: PointerEvent) {
  onPointerMove(e);
  onLightMove(e);
}
function onRailLeave() {
  reset();
  onLightLeave();
}
</script>

<template>
  <TooltipProvider :delay-duration="120">
    <div class="app-rail-edge" :class="{ 'app-rail-edge--away': away }" aria-hidden="true" />
    <nav
      :ref="setNav"
      class="app-rail app-rail--lens chrome-float lg"
      :class="{ 'app-rail--magnify': magnify, 'app-rail--away': away, 'app-rail--compact': compact }"
      :style="pillStyle"
      aria-label="Apps"
      data-app-rail
      @keydown="onRowKeydown"
      @pointermove="onRailMove"
      @pointerleave="onRailLeave"
      @transitionend.self="onRailSettled"
    >
      <!-- Where the chips magnify, the open app's own chip is filled and grows with
           the rest: a shape behind it stayed its resting size. -->
      <span v-if="!magnify" class="app-rail__lens" :style="lensStyle" aria-hidden="true" />
      <template v-for="(group, g) in groups" :key="g">
        <span v-if="g > 0" class="app-rail__divider" aria-hidden="true" />
        <ul class="app-rail__list" :class="{ 'app-rail__list--foot': group[0]?.foot }">
          <li v-for="item in group" :key="item.id">
            <Tooltip>
              <TooltipTrigger as-child>
                <NuxtLink
                  :to="item.to"
                  class="app-rail__item"
                  :class="{ 'app-rail__item--on': item.id === activeId }"
                  :style="linkStyle(item.id)"
                  :ref="setCellRef(cellIndex(item.id))"
                  :aria-current="item.id === activeId ? 'true' : undefined"
                  :aria-haspopup="opensList(item.id) ? 'dialog' : undefined"
                  :data-rail-app="item.id"
                  @click.capture="onTap($event, item.id)"
                  @click="emit('select', item.id)"
                >
                  <span class="app-rail__chip" :style="chipStyle(item.id)">
                    <Icon :name="`lucide:${item.icon}`" class="app-rail__icon" aria-hidden="true" />
                    <span v-if="item.badge" class="app-rail__badge" aria-hidden="true">{{ count(item.badge) }}</span>
                  </span>
                  <span class="sr-only">{{ item.label }}</span>
                  <span v-if="item.badge" class="sr-only">, {{ item.badge }} waiting</span>
                </NuxtLink>
              </TooltipTrigger>
              <AppTooltipContent side="top" :side-offset="magnify ? 22 : 10" class="z-[70]">
                {{ item.label }}
              </AppTooltipContent>
            </Tooltip>
          </li>
          <li v-if="compact && hasMore && g === 0">
            <!-- allow-raw-button: a cell of the pill, the same as its link siblings -->
            <button
              type="button"
              :ref="setCellRef(cellIndex('more'))"
              class="app-rail__item"
              :class="{ 'app-rail__item--on': moreActive }"
              :aria-current="moreActive ? 'true' : undefined"
              aria-haspopup="dialog"
              data-rail-more
              @click="emit('more')"
            >
              <span class="app-rail__chip">
                <Icon name="lucide:ellipsis" class="app-rail__icon" aria-hidden="true" />
                <span v-if="moreBadge" class="app-rail__badge" aria-hidden="true">{{ count(moreBadge) }}</span>
              </span>
              <span class="sr-only">More</span>
              <span v-if="moreBadge" class="sr-only">, {{ moreBadge }} waiting</span>
            </button>
          </li>
        </ul>
      </template>
    </nav>
  </TooltipProvider>
</template>

<!-- Styles: core/app/assets/css/rail.css, shared with Org/Landing/LandingDock.vue. -->
