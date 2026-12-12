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

// ── Magnification ──────────────────────────────────────────────────────────
const MAGNIFY_QUERY =
  "(min-width: 980px) and (any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)";
const REACH = 160;
const PEAK = 0.65;
const CHIP = 32;

const magnifyMatches = ref(false);
const magnify = computed(() => magnifyMatches.value && !props.compact);
const scales = ref<Record<string, number>>({});
const shifts = ref<Record<string, number>>({});
const grow = ref({ left: 0, right: 0 });

let query: MediaQueryList | null = null;
const syncMagnify = () => {
  magnifyMatches.value = !!query?.matches;
  if (!magnify.value) reset();
};
onMounted(() => {
  if (typeof window.matchMedia !== "function") return;
  query = window.matchMedia(MAGNIFY_QUERY);
  syncMagnify();
  query.addEventListener("change", syncMagnify);
});
onBeforeUnmount(() => query?.removeEventListener("change", syncMagnify));

function reset() {
  scales.value = {};
  shifts.value = {};
  grow.value = { left: 0, right: 0 };
}

function onPointerMove(e: PointerEvent) {
  if (!magnify.value || e.pointerType !== "mouse" || !railEl.value) return;
  const links = railEl.value.querySelectorAll<HTMLElement>("[data-rail-app]");
  // Measured from each link's resting centre: its current translate is taken
  // off, or the chips would chase their own shift.
  const data = Array.from(links, (el) => {
    const id = el.dataset.railApp!;
    const rect = el.getBoundingClientRect();
    const centre = rect.left + rect.width / 2 - (shifts.value[id] ?? 0);
    const t = Math.max(0, 1 - Math.abs(e.clientX - centre) / REACH);
    return { id, scale: 1 + t * t * (3 - 2 * t) * PEAK };
  });
  // Each chip's extra width pushes the ones after it right and those before it
  // left by half, so the gap opens round the pointer.
  const nextShifts: Record<string, number> = {};
  const nextScales: Record<string, number> = {};
  data.forEach((cur, i) => {
    let shift = 0;
    data.forEach((other, j) => {
      if (j === i) return;
      const half = ((other.scale - 1) * CHIP) / 2;
      shift += j < i ? half : -half;
    });
    nextShifts[cur.id] = shift;
    nextScales[cur.id] = cur.scale;
  });
  // The pill grows at each end by however far its end chips overhang.
  const overhang = (entry: (typeof data)[number] | undefined, sign: 1 | -1) =>
    entry ? Math.max(0, sign * (nextShifts[entry.id] ?? 0) + ((entry.scale - 1) * CHIP) / 2) : 0;
  scales.value = nextScales;
  shifts.value = nextShifts;
  grow.value = { left: overhang(data[0], -1), right: overhang(data[data.length - 1], 1) };
}

const pillStyle = computed(() =>
  grow.value.left || grow.value.right
    ? { "--rail-grow-l": `${grow.value.left.toFixed(2)}px`, "--rail-grow-r": `${grow.value.right.toFixed(2)}px` }
    : undefined
);
const linkStyle = (id: string) => {
  const x = shifts.value[id] ?? 0;
  return Math.abs(x) < 0.25 ? undefined : { transform: `translateX(${x.toFixed(2)}px)` };
};
const chipStyle = (id: string) => {
  const s = scales.value[id] ?? 1;
  return s === 1 ? undefined : { transform: `scale(${s.toFixed(3)})` };
};
</script>

<template>
  <TooltipProvider :delay-duration="120">
    <nav
      ref="railEl"
      class="app-rail chrome-float material-rail"
      :class="{ 'app-rail--magnify': magnify, 'app-rail--away': away, 'app-rail--compact': compact }"
      :style="pillStyle"
      aria-label="Apps"
      data-app-rail
      @keydown="onRowKeydown"
      @pointermove="onPointerMove"
      @pointerleave="reset"
    >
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

<style scoped>
/* Fixed at the bottom, centred on the room the page has: a docked inspector
   (≥1280px, --inspector-pad) takes the right of the window, so the pill centres
   on what is left of it. `overflow: visible` lets magnified chips rise out. */
.app-rail {
  --_accent: hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l));
  position: fixed;
  z-index: 40;
  left: calc(50% - var(--inspector-pad, 0px) / 2);
  bottom: calc(var(--float-inset) + var(--safe-bottom));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0.5rem calc(1rem + var(--rail-grow-r, 0px)) 0.5rem calc(1rem + var(--rail-grow-l, 0px));
  overflow: visible;
  border-radius: 9999px;
  user-select: none;
  transition: padding 80ms ease-out;
}
/* Away (Messages): down past the window's edge on the spring, fading as it
   goes. `visibility` lands after the slide, so the pill leaves the tab order,
   and comes back at once on the way up. Earnest's timings. */
.app-rail--away {
  transform: translate(-50%, calc(100% + 2 * var(--float-inset) + var(--safe-bottom)));
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
@media (prefers-reduced-motion: no-preference) {
  .app-rail {
    transition:
      padding 80ms ease-out,
      left 400ms var(--spring),
      transform 420ms var(--spring),
      opacity 300ms ease,
      visibility 0s;
  }
  .app-rail--away {
    transition:
      padding 80ms ease-out,
      left 400ms var(--spring),
      transform 420ms var(--spring),
      opacity 300ms ease,
      visibility 0s 420ms;
  }
}
/* Below 1024px: centred in the window, inside 1rem each side. Six 44px cells
   fit 288px (320 wide) with a 2px gap and 6px at the pill's ends; from 360px
   there is room to breathe. The cells never shrink. */
.app-rail--compact {
  max-width: calc(100vw - 2rem);
  width: max-content;
  padding: 0.25rem 6px;
  gap: 2px;
}
.app-rail--compact .app-rail__list {
  gap: 2px;
}
.app-rail--compact .app-rail__item {
  min-width: 44px;
  min-height: 44px;
}
@media (min-width: 360px) {
  .app-rail--compact,
  .app-rail--compact .app-rail__list {
    gap: 4px;
  }
  .app-rail--compact {
    padding: 0.375rem 0.5rem;
  }
}
.app-rail__list {
  display: flex;
  align-items: center;
  gap: 8px;
}
.app-rail__divider {
  align-self: center;
  width: 1px;
  height: 1.5rem;
  background: var(--border);
}
/* The hit target: at least --target-min (28px for a mouse, 44px for a finger),
   the chip centred in it. Magnification slides it, never shrinks it. */
.app-rail__item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: var(--target-min, 44px);
  min-height: var(--target-min, 44px);
  padding: 2px;
  /* The item is square, so its focus ring follows the chip's circle. */
  border-radius: var(--app-icon-radius);
  color: var(--theme-text-secondary);
  transition:
    color 200ms var(--ease-out-expo),
    transform 80ms ease-out;
}
.app-rail__item:focus-visible {
  outline-offset: 3px;
}
.app-rail--magnify:hover .app-rail__item {
  will-change: transform;
}
.app-rail__chip {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--app-icon-radius);
  transform-origin: center bottom;
  background: linear-gradient(
    160deg,
    color-mix(in srgb, var(--theme-text-primary) 4%, var(--chrome-float)) 0%,
    color-mix(in srgb, var(--theme-text-primary) 10%, var(--chrome-float)) 100%
  );
  box-shadow: var(--mat-hairline);
  transition:
    background 200ms var(--ease-out-expo),
    box-shadow 200ms var(--ease-out-expo),
    transform 80ms ease-out;
}
.app-rail__icon {
  width: 19px;
  height: 19px;
}
.app-rail__item:hover {
  color: var(--theme-text-primary);
}
.app-rail__item:hover .app-rail__chip {
  background: linear-gradient(
    160deg,
    color-mix(in srgb, var(--theme-text-primary) 7%, var(--chrome-float)) 0%,
    color-mix(in srgb, var(--theme-text-primary) 14%, var(--chrome-float)) 100%
  );
  box-shadow: var(--mat-hairline), var(--mat-shadow-1);
}
/* The open app: the person's accent, deeper, lifted, and ringed. */
.app-rail__item--on {
  color: var(--theme-text-primary);
}
.app-rail__item--on .app-rail__chip,
.app-rail__item--on:hover .app-rail__chip {
  background: linear-gradient(
    160deg,
    color-mix(in srgb, var(--_accent) calc(16% * var(--glass-tint, 1)), var(--chrome-float)) 0%,
    color-mix(in srgb, var(--_accent) calc(34% * var(--glass-tint, 1)), var(--chrome-float)) 100%
  );
  box-shadow:
    var(--mat-hairline),
    0 4px 12px -3px color-mix(in srgb, var(--_accent) 50%, transparent);
  outline: 1.25px solid var(--_accent);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: no-preference) {
  .app-rail__item:hover .app-rail__chip {
    transform: translateY(-2px);
  }
  .app-rail__item--on .app-rail__chip {
    transform: translateY(-1px);
  }
}
.app-rail__badge {
  position: absolute;
  top: var(--app-badge-inset);
  right: var(--app-badge-inset);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--destructive);
  color: var(--destructive-foreground);
  /* allow-type-px: Earnest's dock badge, a 16px capsule holding up to "99+" */
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 0 0 1.5px var(--chrome-float);
  pointer-events: none;
}
</style>
