<script setup lang="ts">
import { NAV_LAYOUTS, SETUP_HUB, dockGroupOf, isAdminLayout, meets, navEntry, phoneSlots } from "#core/shared/nav/registry";
import { toAppDef, type AppDef } from "#core/app/composables/useAppNav";
import { afterFirstFrame, DURATION } from "#core/shared/motion";

const { user } = useDirectusAuth();
const route = useRoute();

// The dock has one setting (Session 18): "Show app names", ON by default since
// operate-first Session 6 (D1), in Appearance (useAppearance owns it with the
// tint). Otherwise bottom only, and
// every chip in the person's tint (useAppearance writes --app-accent-*; Tint
// off drains the chips with the glass). The device's Reduce Transparency, not
// a switch, decides whether the pill is glass. With names off the open app is
// marked on its chip (a ring in the ink with a gap, a faint tinted fill), a
// pointer still gets the name in a tooltip, and every chip keeps its label.
const { isOnOrgPage, apps: layoutApps, activeKey, badges, go, setOrder: saveOrder } = useDockApps();
const { dockNames } = useAppearance();

// The pill's height, for what must clear it (an immersive page's foot, the
// phone's toasts): names on or off changes it, so it is measured, not assumed.
const pillEl = ref<HTMLElement | null>(null);
useChromeHeight(pillEl, "--app-dock-h");
const nav = useNavContext();
const { verbs, run } = useCreateVerbs();

// Setup leaves the dock once a community is running (D3, plan §3.3): it is
// reached from the community switcher ("Set up …") and Search, which still
// read it from the registry's layout. While setting up, the dock IS Setup's
// areas (NAV_LAYOUTS.setup), untouched here.
const apps = computed<AppDef[]>(() =>
  nav.layout.value === "admin" ? layoutApps.value.filter((a) => a.key !== SETUP_HUB) : layoutApps.value
);
/** A reorder of what the dock shows keeps the hidden entries where they were (at the end). */
const setOrder = (list: AppDef[]) => {
  const shown = new Set(list.map((a) => a.key));
  saveOrder([...list, ...layoutApps.value.filter((a) => !shown.has(a.key))]);
};

// ---- The phone's dock (compact width) --------------------------------------
// A row of seven hubs does not fit a phone, so at compact width (< 640, the
// shared width class) the dock is five named tabs: four hubs and More (D1;
// for a running admin Today, Work, Money, Community, More). The hub you are
// in is always one of the four. More opens a card exactly as wide as the dock
// with the rest of the hubs and the create verbs ("+ New" has no room in a
// phone's header). The card is the floating layer, like the dock.
// A member's and a manager's phone dock is fixed instead (Session 12 fix #2):
// the same four slots on every route (the registry's PHONE_SLOTS: Home,
// Payments, Requests, Meetings for a member), the page you are on in More when
// it is not one of them.
const COMPACT_SLOTS = 4;
const fixedSlots = computed(() => !isAdminLayout(nav.layout.value));
const { isCompact, pointer } = useWidthClass();

// Destinations a phone used to reach only from the old menu sheet (a member's
// Vendors): the registry's `sheet` layout, minus what the dock already holds
// (by entry or by page). Members' layouts only: an admin's sections already
// reach the same pages (People › Board, Records › Documents), and the member
// copies beside them read as duplicates.
const extras = computed<AppDef[]>(() => {
  if (isAdminLayout(nav.layout.value)) return [];
  const held = new Set(apps.value.map((a) => a.key));
  const paths = new Set(apps.value.map((a) => a.path));
  return NAV_LAYOUTS.sheet.flatMap((id) => {
    const e = navEntry(id);
    return e && !held.has(e.id) && !paths.has(e.path) && meets(e, nav.ctx.value) ? [toAppDef(e)] : [];
  });
});

const needsMore = computed(
  () => isCompact.value && (apps.value.length > COMPACT_SLOTS + 1 || extras.value.length > 0 || verbs.value.length > 0)
);
const phone = computed(() => phoneSlots(nav.layout.value, apps.value, COMPACT_SLOTS));
const shownApps = computed<AppDef[]>(() => {
  if (!needsMore.value) return apps.value;
  if (fixedSlots.value) return phone.value.slots;
  const first = apps.value.slice(0, COMPACT_SLOTS);
  const active = apps.value.find((a) => a.key === activeKey.value);
  if (!active || first.some((a) => a.key === active.key)) return first;
  return [...first.slice(0, COMPACT_SLOTS - 1), active];
});
const moreApps = computed<AppDef[]>(() => {
  if (!needsMore.value) return [];
  if (fixedSlots.value) return [...phone.value.more, ...extras.value];
  const shown = new Set(shownApps.value.map((a) => a.key));
  return [...apps.value.filter((a) => !shown.has(a.key)), ...extras.value];
});
const moreUnread = computed(() => moreApps.value.reduce((n, a) => n + (badges.value[a.key] || 0), 0));
const moreLabel = computed(() => (moreUnread.value > 0 ? `More, ${moreUnread.value} unread` : "More"));

// ---- The Apps card ----------------------------------------------------------
// Overlay policy (core/shared/motion): it mounts in its closed pose and opens
// after the first frame; the apps follow in the App Library's 28ms stagger
// (`apps-chip-in`). Not a modal: Esc, a tap outside or a route change close it,
// and Esc hands focus back to the Apps button.
const cardId = useId();
const moreButton = ref<HTMLElement | null>(null);
const card = ref<HTMLElement | null>(null);
const cardRendered = ref(false);
const cardOpen = ref(false);
const entering = ref(false);
let cancelFrame: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const clearTimer = () => {
  if (timer) clearTimeout(timer);
  timer = null;
};

function showCard() {
  if (cardRendered.value) return;
  clearTimer();
  cardRendered.value = true;
  entering.value = true;
  cancelFrame = afterFirstFrame(() => {
    cardOpen.value = true;
  });
  timer = setTimeout(() => (entering.value = false), moreApps.value.length * 28 + 360);
}
function hideCard(opts?: { focus?: boolean }) {
  if (!cardRendered.value) return;
  cancelFrame?.();
  clearTimer();
  cardOpen.value = false;
  entering.value = false;
  timer = setTimeout(() => (cardRendered.value = false), DURATION.fast);
  if (opts?.focus) nextTick(() => moreButton.value?.focus());
}
const toggleCard = () => (cardRendered.value && cardOpen.value ? hideCard() : showCard());

function onKeydown(e: KeyboardEvent) {
  if (e.key !== "Escape" || !cardRendered.value) return;
  e.stopPropagation();
  hideCard({ focus: true });
}
function onPointerDown(e: PointerEvent) {
  if (!cardRendered.value || !(e.target instanceof Node)) return;
  if (card.value?.contains(e.target) || moreButton.value?.contains(e.target)) return;
  hideCard();
}
watch(cardRendered, (on) => {
  if (!import.meta.client) return;
  if (on) {
    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
  } else {
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
  }
});
watch(
  () => route.fullPath,
  () => hideCard()
);
watch(needsMore, (v) => {
  if (!v) hideCard();
});
onBeforeUnmount(() => {
  cancelFrame?.();
  clearTimer();
  if (import.meta.client) {
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
  }
});

// ---- Folding out of the way (compact only) ---------------------------------
// Plan-apple-platform-direction session 5, after Earnest (E§6e). Scrolling the
// page down folds the dock to one circle, the app you are in, the way iOS
// minimises its tab bar. It comes back on 24px of upward travel, near the top
// (≤ 40px), on a tap or keyboard focus on the circle, on a route change, and
// when the width leaves compact. It folds after 48px of downward travel and
// only on a page with at least 160px of scroll, so a page that nearly fits
// never folds. Only the document's own scroll counts: an immersive page
// (Channels) scrolls inside itself and keeps its dock.
//
// Two heights: the fold is a transform, so the pill keeps its layout box and
// `--app-dock-h` (measured above) holds while folded — the immersive page's
// foot padding reads it, and shrinking that padding mid-scroll would clamp the
// scroll at the end, read as a scroll up and reopen the dock. What rides the
// dock (the phone's toasts, the soft edge) reads `--app-dock-live-h`, which
// drops to the circle while folded.
const FOLD_AFTER = 48;
const UNFOLD_AFTER = 24;
const NEAR_TOP = 40;
const MIN_SCROLL = 160;
const FOLDED_H = "52px"; // the 44px chip and 4px of glass around it

const folded = ref(false);
const foldChip = ref<HTMLElement | null>(null);
const immersive = computed(() => !!route.meta.immersive);
const showEdge = computed(() => isCompact.value && !immersive.value);
const activeApp = computed(() => apps.value.find((a) => a.key === activeKey.value) ?? null);
const totalUnread = computed(() => Object.values(badges.value).reduce((n, v) => n + (v || 0), 0));
const foldLabel = computed(() =>
  totalUnread.value > 0 ? `Show app navigation, ${totalUnread.value} unread` : "Show app navigation"
);

let lastY: number | null = null;
let down = 0;
let up = 0;
function resetTravel() {
  lastY = null;
  down = 0;
  up = 0;
}
function onScroll() {
  if (!isCompact.value || cardRendered.value) return;
  const root = document.documentElement;
  const max = root.scrollHeight - window.innerHeight;
  // Clamp: the rubber band past either end must not read as travel.
  const y = Math.min(Math.max(window.scrollY, 0), Math.max(max, 0));
  if (lastY === null) {
    lastY = y;
    return;
  }
  const dy = y - lastY;
  lastY = y;
  if (y <= NEAR_TOP) {
    folded.value = false;
    down = up = 0;
    return;
  }
  if (dy > 0) {
    down += dy;
    up = 0;
    if (!folded.value && down >= FOLD_AFTER && max >= MIN_SCROLL) folded.value = true;
  } else if (dy < 0) {
    up -= dy;
    down = 0;
    if (folded.value && up >= UNFOLD_AFTER) folded.value = false;
  }
}
function unfold(opts?: { focus?: boolean }) {
  if (!folded.value) return;
  folded.value = false;
  down = up = 0;
  if (opts?.focus) {
    nextTick(() => {
      const i = shownApps.value.findIndex((a) => a.key === activeKey.value);
      (chipEls.value[i >= 0 ? i : 0] ?? moreButton.value)?.focus({ preventScroll: true });
    });
  }
}
// A keyboard reaching the circle opens the dock and lands on the open app; a
// pointer's focus waits for its click.
function onFoldFocus(e: FocusEvent) {
  if ((e.target as HTMLElement).matches(":focus-visible")) unfold({ focus: true });
}

watch(
  () => route.fullPath,
  () => {
    folded.value = false;
    resetTravel();
  }
);
watch(isCompact, (c) => {
  if (!c) folded.value = false;
  resetTravel();
});
watch(folded, (f) => {
  if (!import.meta.client) return;
  if (f) document.documentElement.style.setProperty("--app-dock-live-h", FOLDED_H);
  else document.documentElement.style.removeProperty("--app-dock-live-h");
});
onMounted(() => window.addEventListener("scroll", onScroll, { passive: true }));
onBeforeUnmount(() => {
  window.removeEventListener("scroll", onScroll);
  document.documentElement.style.removeProperty("--app-dock-live-h");
});

const onAppClick = go;
const onVerb = (id: Parameters<typeof run>[0]) => {
  hideCard();
  run(id);
};

// ---- macOS-style magnification (a fine pointer, regular width and up) ----
const REACH = 170; // px of influence on each side of the cursor
const MAX = 0.5; // peak extra scale (1.5x at the cursor)
const SPREAD = 18; // px of layout margin per unit of growth (expands the pill)
const chipEls = ref<HTMLElement[]>([]);
const magnify = ref<{ scale: number }[]>([]);
const setChipRef = (el: any, i: number) => {
  if (el) chipEls.value[i] = el as HTMLElement;
};

// The full row and a mouse: the same width line as the row itself, so the
// two never disagree between 640 and 767.
const canMagnify = () => !isCompact.value && pointer.value === "fine";

const smoothstep = (t: number) => t * t * (3 - 2 * t);

const onPointerMove = (e: PointerEvent) => {
  if (!canMagnify()) return reset();
  const cursorX = e.clientX;
  magnify.value = shownApps.value.map((_, i) => {
    const el = chipEls.value[i];
    if (!el) return { scale: 1 };
    const r = el.getBoundingClientRect();
    const center = r.left + r.width / 2;
    const dx = Math.abs(cursorX - center);
    const t = dx >= REACH ? 0 : 1 - dx / REACH;
    const scale = 1 + smoothstep(t) * MAX;
    return { scale };
  });
};
const reset = () => {
  magnify.value = shownApps.value.map(() => ({ scale: 1 }));
};
// Scale lifts the chip; horizontal margin spreads neighbours in LAYOUT so the
// glass pill background actually grows to wrap the magnified icons.
// A member's or manager's dock, from regular width: a hairline and a gap where
// one of §3.2's groups ends and the next begins (Session 12 fix #3).
const GROUP_GAP = 12;
const groupOf = (key: string) => (fixedSlots.value ? dockGroupOf(key) : null);
const groupStart = (i: number): boolean => {
  if (!fixedSlots.value || isCompact.value || i === 0) return false;
  const a = shownApps.value[i - 1];
  const b = shownApps.value[i];
  return !!a && !!b && groupOf(a.key) !== groupOf(b.key);
};
const chipStyle = (i: number) => {
  const m = magnify.value[i] || { scale: 1 };
  const mx = Math.max(0, m.scale - 1) * SPREAD;
  return {
    transform: `scale(${m.scale})`,
    marginLeft: `${mx + (groupStart(i) ? GROUP_GAP : 0)}px`,
    marginRight: `${mx}px`,
  };
};

watch(shownApps, reset, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <!-- The soft scroll edge (earnest-ui.css): compact only, behind the dock. -->
    <div v-if="user && isOnOrgPage && showEdge" class="app-scroll-edge" aria-hidden="true" data-dock-edge />
    <nav
      v-if="user && isOnOrgPage"
      class="app-dock ui-kit"
      :class="{ 'app-dock--names': dockNames, 'app-dock--folded': folded }"
      aria-label="App navigation"
      :data-dock-folded="folded ? '' : undefined"
    >
      <div class="app-dock__stack">
        <!-- The Apps card: as wide as the dock under it (it never widens it). -->
        <section
          v-if="cardRendered"
          :id="cardId"
          ref="card"
          class="app-dock__card glass-surface glass-surface--strong"
          :class="{ 'is-open': cardOpen }"
          aria-label="More"
          data-dock-more
        >
          <ul v-if="moreApps.length" class="app-dock__grid" :class="{ 'is-entering': entering }">
            <li v-for="(app, i) in moreApps" :key="app.key" class="app-dock__grid-item" :style="{ '--i': i }">
              <button
                type="button"
                class="dock-item dock-item--grid"
                :class="{ 'dock-item--active': app.key === activeKey }"
                :aria-current="app.key === activeKey ? 'page' : undefined"
                :data-dock-more-app="app.key"
                @click="onAppClick(app)"
              >
                <span class="dock-item__chip">
                  <Icon :name="'i-lucide-' + app.icon" class="dock-item__icon" />
                  <span v-if="badges[app.key]" class="dock-item__badge">
                    {{ badges[app.key]! > 9 ? "9+" : badges[app.key] }}
                  </span>
                </span>
                <span class="dock-item__label">{{ app.label }}</span>
              </button>
            </li>
          </ul>
          <template v-if="verbs.length">
            <p class="type-micro app-dock__card-label">Create</p>
            <ul class="app-dock__verbs">
              <li v-for="v in verbs" :key="v.id">
                <button type="button" class="app-dock__verb text-sm" :data-create-verb="v.id" @click="onVerb(v.id)">
                  <Icon :name="v.icon" class="app-dock__verb-icon" />
                  <span>{{ v.label }}</span>
                </button>
              </li>
            </ul>
          </template>
        </section>

        <div
          ref="pillEl"
          class="app-dock__pill glass-surface glass-surface--strong"
          :inert="folded || undefined"
          @pointermove="onPointerMove"
          @pointerleave="reset"
        >
          <AppSortable
            :model-value="shownApps"
            item-key="key"
            label="dock"
            orientation="horizontal"
            :disabled="needsMore || fixedSlots"
            class="app-dock__row"
            item-class="app-dock__slot"
            @update:model-value="setOrder"
          >
            <template #item="{ element: app, index: i }">
              <button
                :ref="(el) => setChipRef(el, i)"
                type="button"
                class="dock-item"
                :class="{ 'dock-item--active': app.key === activeKey, 'dock-item--group-start': groupStart(i) }"
                :style="chipStyle(i)"
                :data-dock-group="groupOf(app.key) ?? undefined"
                :data-dock-app="app.key"
                :aria-label="app.label"
                :aria-current="app.key === activeKey ? 'page' : undefined"
                @click="onAppClick(app)"
              >
                <span class="dock-item__tip">{{ app.label }}</span>
                <span class="dock-item__chip">
                  <Icon :name="'i-lucide-' + app.icon" class="dock-item__icon" />
                  <span v-if="badges[app.key]" class="dock-item__badge">
                    {{ badges[app.key] > 9 ? "9+" : badges[app.key] }}
                  </span>
                </span>
                <span v-if="dockNames" class="dock-item__label">{{ app.label }}</span>
              </button>
            </template>
          </AppSortable>

          <button
            v-if="needsMore"
            ref="moreButton"
            type="button"
            class="dock-item dock-item--more"
            :class="{ 'is-open': cardOpen }"
            :aria-expanded="cardOpen"
            :aria-controls="cardId"
            :aria-label="cardOpen ? 'Close more apps' : moreLabel"
            data-dock-more-trigger
            @click="toggleCard"
          >
            <span class="dock-item__tip">{{ cardOpen ? "Close" : "More" }}</span>
            <span class="dock-item__chip">
              <Icon :name="cardOpen ? 'i-lucide-x' : 'i-lucide-menu'" class="dock-item__icon" />
              <span v-if="moreUnread > 0 && !cardOpen" class="dock-item__dot" aria-hidden="true" />
            </span>
            <span v-if="dockNames" class="dock-item__label">{{ cardOpen ? "Close" : "More" }}</span>
          </button>
        </div>

        <!-- Folded: one circle, the app you are in. A tap brings the dock back. -->
        <button
          v-if="isCompact"
          ref="foldChip"
          type="button"
          class="app-dock__fold glass-surface glass-surface--strong"
          :inert="!folded || undefined"
          :aria-label="foldLabel"
          data-dock-fold
          @focus="onFoldFocus"
          @click="unfold({ focus: true })"
        >
          <span class="dock-item" :class="{ 'dock-item--active': activeApp }">
            <span class="dock-item__chip">
              <Icon :name="activeApp ? 'i-lucide-' + activeApp.icon : 'i-lucide-layout-grid'" class="dock-item__icon" />
              <span v-if="totalUnread > 0" class="dock-item__dot" aria-hidden="true" />
            </span>
          </span>
        </button>
      </div>
    </nav>
  </Teleport>
</template>

<style scoped>
.app-dock {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  z-index: 50;
  pointer-events: none;
  display: flex;
  justify-content: center;
}
/* Centred in the safe area, not the screen: on a phone on its side the
   notch takes one edge. Upright both side insets are 0 and this is 50%. */
.app-dock {
  bottom: max(1rem, var(--safe-bottom));
  left: calc(50% + (var(--safe-left) - var(--safe-right) - var(--inspector-pad, 0px)) / 2);
}
/* A docked inspector (≥1280px) takes the right of the window; the dock centres
   on what is left, so it never sits under the column. */
@media (prefers-reduced-motion: no-preference) {
  .app-dock {
    transition: left 400ms var(--spring);
  }
}
/* The pill and the Apps card above it, one column. The column is as wide as
   the pill: the card asks for no width of its own (`width: 0`) and fills the
   column (`min-width: 100%`), so it can never widen the dock. */
.app-dock__stack {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.625rem;
}

/* ---- The Apps card (phones) ---- */
.app-dock__card {
  pointer-events: auto;
  width: 0;
  min-width: 100%;
  max-height: min(70dvh, 34rem);
  overflow-y: auto;
  padding: 0.75rem 0.625rem;
  border-radius: 1.75rem;
  transform-origin: bottom center;
  opacity: 0;
  transform: scale(0.94) translateY(8px);
  /* Leaving: quicker than arriving, accelerating, no stagger. */
  transition:
    opacity var(--motion-fast, 160ms) var(--ease-exit),
    transform var(--motion-fast, 160ms) var(--ease-exit);
}
.app-dock__card.is-open {
  opacity: 1;
  transform: none;
  transition:
    opacity var(--motion-panel, 460ms) var(--spring),
    transform var(--motion-panel, 460ms) var(--spring);
}
.app-dock__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  row-gap: 0.75rem;
  margin: 0;
  padding: 0.25rem 0;
  list-style: none;
}
.app-dock__grid.is-entering .app-dock__grid-item {
  animation: apps-chip-in 320ms var(--spring-bounce) backwards;
  animation-delay: calc(var(--i, 0) * 28ms);
}
.dock-item--grid {
  width: 100%;
}
/* The More card's cells are narrower than a label can be: a third line
   rather than a cut name. A single word wider than the cell
   ("Responsibilities" on a 402 pt phone) hyphenates instead of being
   clipped mid-word; `overflow-wrap` is the fallback where no dictionary is. */
.dock-item--grid .dock-item__label {
  width: auto;
  max-width: 100%;
  -webkit-hyphens: auto;
  hyphens: auto;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 3;
  line-clamp: 3;
}
.app-dock__card-label {
  margin: 0.75rem 0.375rem 0.375rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--theme-border-light);
}
.app-dock__grid + .app-dock__card-label {
  margin-top: 0.5rem;
}
.app-dock__verbs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.375rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.app-dock__verb {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  min-height: 2.75rem;
  padding: 0.375rem 0.625rem;
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--theme-bg-secondary) 70%, transparent);
  color: var(--theme-text-primary);
  font-weight: 500;
  line-height: 1.25;
  text-align: left;
}
.app-dock__verb:hover {
  background: var(--theme-bg-secondary);
}
.app-dock__verb:focus-visible,
.dock-item:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: 2px;
}
.app-dock__verb-icon {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  color: var(--theme-accent-primary);
}

/* The Apps chip: neutral, so it reads as "more", not as an app. Open, it turns
   to the ink and its glyph becomes a close. */
.dock-item--more .dock-item__chip {
  background: var(--theme-bg-secondary);
  border-color: var(--theme-border-secondary);
}
.dock-item--more .dock-item__icon {
  color: var(--theme-text-secondary);
  filter: none;
}
.dock-item--more.is-open .dock-item__chip {
  background: var(--theme-text-primary);
  border-color: var(--theme-text-primary);
}
.dock-item--more.is-open .dock-item__icon {
  color: var(--theme-bg-elevated);
}
.dock-item__dot {
  position: absolute;
  top: 1px;
  right: 1px;
  width: 10px;
  height: 10px;
  border-radius: 9999px;
  background: var(--destructive);
  box-shadow: 0 0 0 2px var(--theme-card-bg);
}

/* The row and its slots are rendered inside AppSortable (vuedraggable's root
   and its item wrappers), past this component's scope, so they need :deep(). */
.app-dock__pill :deep(.app-dock__row) {
  display: flex;
  /* Chips line up at the top; a label on two lines hangs below its own. */
  align-items: flex-start;
  gap: 0.5rem;
}
.app-dock__pill :deep(.app-dock__slot) {
  display: flex;
}
.app-dock__pill {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.5rem 0.8rem;
  border-radius: 9999px;
  /* Visible overflow so magnified icons rise above the pill (macOS dock),
     and the flex row + glass background grow with the chips' margins. */
  overflow: visible;
  transform-origin: bottom center;
  transition:
    padding 90ms ease-out,
    opacity var(--motion-base, 240ms) var(--spring-out),
    transform var(--motion-panel, 460ms) var(--spring);
}

/* ---- Folded (compact) ----
   The pill shrinks into the circle and keeps its layout box (the held
   --app-dock-h); the circle grows out of the pill's foot. Both stay mounted,
   so either way is one transition. */
.app-dock__stack {
  position: relative;
}
.app-dock--folded .app-dock__pill {
  opacity: 0;
  transform: translateY(4px) scale(0.3);
  pointer-events: none;
  transition:
    opacity var(--motion-fast, 160ms) var(--ease-exit),
    transform var(--motion-base, 240ms) var(--spring-out);
}
.app-dock__fold {
  position: absolute;
  bottom: 0;
  left: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border-radius: 9999px;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) scale(1.6);
  transition:
    opacity var(--motion-fast, 160ms) var(--ease-exit),
    transform var(--motion-base, 240ms) var(--spring-out);
}
.app-dock--folded .app-dock__fold {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-50%) scale(1);
  transition:
    opacity var(--motion-base, 240ms) var(--spring-out),
    transform var(--motion-panel, 460ms) var(--spring);
}
.app-dock__fold:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: 2px;
}
.app-dock__fold:active {
  scale: 0.92;
}
/* The circle holds a chip, not a button of its own: no press scale twice. */
.app-dock__fold .dock-item {
  pointer-events: none;
}

/* Every chip wears the person's tint; Tint off (--glass-tint 0) drains its
   saturation, so the icons go neutral with the glass. */
.dock-item {
  --c-h: var(--app-accent-h);
  --c-s: calc(var(--app-accent-s) * var(--glass-tint, 1));
  --c-l: var(--app-accent-l);
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  background: transparent;
  border: 0;
  padding: 0;
  cursor: pointer;
  transform-origin: bottom center;
  transition: transform 90ms ease-out, margin 90ms ease-out,
    scale var(--motion-fast, 160ms) var(--spring);
}
/* Press feedback — composes with the inline magnification transform via the
   independent `scale` property. */
.dock-item:active {
  scale: 0.9;
}

/* Perfect-circle chip — 44px meets the HIG/WCAG 2.5.5 touch-target minimum. */
.dock-item__chip {
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  /* A frosted chip with the icon in the tint (no blur of its own: the pill is the glass). */
  background: color-mix(in srgb, var(--theme-bg-elevated, #fff) 60%, transparent);
  border: 1px solid hsl(var(--c-h) var(--c-s) 60% / 0.25);
  box-shadow:
    inset 0 1px 0 hsl(0 0% 100% / 0.3),
    0 2px 6px -2px hsl(var(--c-h) var(--c-s) 30% / 0.25);
  transition: box-shadow 200ms var(--ease-out-expo), border-color 200ms ease;
}
.dock-item__icon {
  width: 22px;
  height: 22px;
  color: hsl(var(--c-h) var(--c-s) calc(var(--c-l) - 6%));
  filter: drop-shadow(0 1px 1px hsl(var(--c-h) 30% 30% / 0.25));
}

/* Hover tooltip (full app name), floats above the chip */
.dock-item__tip {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%) translateY(4px);
  padding: 3px 9px;
  border-radius: 9999px;
  background: var(--theme-text-primary, #1c1a16);
  color: var(--theme-bg-elevated, #fff);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity 140ms ease, transform 140ms ease;
  z-index: 2;
}
/* Only where the main input hovers. On iOS a tap that reveals hover content
   is spent showing it, so a phone or an iPad with a trackpad attached
   (any-hover: hover, hover: none) needed two taps to open a hub. */
@media (hover: hover) and (pointer: fine) {
  .dock-item:hover .dock-item__tip {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
}
@media (hover: none), (pointer: coarse) {
  .dock-item__tip { display: none; }
}

/* The entry's whole label (one name per destination, §3.3): a long one wraps
   to a second line rather than being shortened. */
.dock-item__label {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  line-height: 1.15;
  /* As wide as the label up to 5.5rem, so the slot widens for it rather
     than squeezing it to the chip; words never break. */
  width: max-content;
  max-width: 5.5rem;
  text-align: center;
  text-wrap: balance;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  color: var(--theme-text-secondary, #6b7280);
}
/* Where a §3.2 group starts: a hairline in the gap before the chip. */
.dock-item--group-start::before {
  content: "";
  position: absolute;
  top: 8px;
  left: -10px;
  width: 1px;
  height: 28px;
  background: var(--theme-border-secondary);
}
/* The open app: its label in the ink (AA on the pill) when names show. */
.dock-item--active .dock-item__label {
  color: var(--theme-accent-primary);
}
/* ...and the chip itself says it, names or not (Session 18): a 2px ring in
   the ink with a 2px gap in the pill's ground, and a faint tinted fill. In
   the pill, the phone's dock and the Apps card alike. */
.dock-item--active .dock-item__chip {
  background: color-mix(in srgb, var(--theme-accent-primary) 12%, var(--theme-bg-elevated));
  border-color: transparent;
  box-shadow:
    0 0 0 2px var(--theme-bg-elevated),
    0 0 0 4px var(--theme-accent-primary);
}
/* Tint off keeps the ring, in the neutral ink. */
:global(html[data-tint='off'] .dock-item--active .dock-item__chip) {
  background: var(--theme-bg-secondary);
  box-shadow:
    0 0 0 2px var(--theme-bg-elevated),
    0 0 0 4px var(--theme-text-primary);
}

.dock-item__badge {
  position: absolute;
  top: -3px;
  right: -3px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 9999px;
  background: hsl(0 80% 55%);
  color: #fff;
  font-size: 9px;
  font-weight: 700;
  line-height: 16px;
  text-align: center;
  box-shadow: 0 0 0 2px var(--theme-card-bg, #fff);
  /* Spring-bounce in when an unread count appears. */
  transform-origin: center;
  animation: badge-pop var(--motion-base, 240ms) var(--spring) both;
}

@media (prefers-reduced-motion: reduce) {
  .app-dock__card,
  .app-dock__card.is-open {
    transform: none;
  }
  .app-dock__grid.is-entering .app-dock__grid-item {
    animation: none;
  }
  .dock-item,
  .dock-item__chip {
    transition: none;
  }
  .dock-item:active {
    scale: 1;
  }
  .dock-item__badge {
    animation: none;
  }
  /* Reduced motion: the pill and the circle cross-fade in place. */
  .app-dock__pill,
  .app-dock--folded .app-dock__pill {
    transform: none;
    transition: opacity var(--motion-fade, 150ms) linear;
  }
  .app-dock__fold,
  .app-dock--folded .app-dock__fold {
    transform: translateX(-50%);
    transition: opacity var(--motion-fade, 150ms) linear;
  }
  .app-dock__fold:active {
    scale: 1;
  }
}
</style>
