<!--
  AppSlideOverStack — single mount-point that renders the global slide-over
  stack with iOS push/pop visuals. Ported from Earnest (P3.5 rewrite).

  Up to 2 panels render at once. Each panel's component is looked up from
  `components/panels/registry.ts` by type string and gets `{ id }` as a
  prop. Position + dim + slide animation live on the stack; chrome (header
  with close/back, body, optional footer) lives inside each panel via
  `<AppSlideOverShell>`.

  Mounted once from `app/layouts/auth.vue` — never per-page.

  Visual spec (Framework7's iOS curve):
    - Spring `var(--spring)` at 400 ms.
    - Incoming panel:  translateX(100%) → 0.
    - Outgoing panel:  translateX(0)    → 100%.
    - Behind panel:    translateX(0) → -20%, scale 0.96, opacity 0.6.
    - Single shared backdrop, deeper dim at depth 2.
    - Reduced motion: nothing slides. Every panel stays at the identity
      transform and only its opacity moves, over --motion-fade (150ms);
      the panel behind keeps its dimming. Unmount timers follow the fade.

  Motion stack — compositor + reactive inline-style: enter/leave is driven
  by `{ visible, leaving }` flags building inline styles, NOT Vue
  <Transition> (whose RAF class-swap stalls in HMR/throttled environments
  and strands panels mid-flight). Timers are setTimeout, not RAF.

  Focus + a11y:
    - reka-ui <FocusScope> traps focus on the top panel (suspended while a
      teleported modal is open above — see useSlideOverFocusTrapSuspend).
    - aria-modal + role=dialog on the top panel only.
    - Body scroll lock while the stack has depth; Escape/backdrop → pop().

  Inspector (plan-apple-platform-direction session 8, Earnest E§6g): from
  1280px none of the modal behaviour above applies — the stack docks as a
  column down the right edge beside the list (see "Inspector" in the
  script). A fullscreen panel stays modal at every width.
-->
<script setup lang="ts">
import { FocusScope } from "reka-ui";
import { useMediaQuery, usePreferredReducedMotion, useScrollLock } from "@vueuse/core";
import { DURATION } from "#core/shared/motion";
import { escapeClaimed } from "#core/shared/escape-passthrough";
import type { FlipFromPayload } from "#core/app/composables/useFlipFromRow";
import { getPanelComponent, getPanelEntry, phoneDestination } from "~/components/panels/registry";
import { INSPECTOR_GAP, INSPECTOR_WIDTH } from "#core/app/composables/useAppSlideOverStack";

// This component is the stack's single owner: it also runs the URL → stack
// reconciliation so layouts only need to mount it.
useAppSlideOverStackUrlSync();

const { stack, depth, pop } = useAppSlideOverStack();

// ── Phones (docs/plan-ux-rollout.md 2.2, W5.4) ──────────────────────────────
// Below 768 px a record is a page: a bottom panel with a route is never drawn
// here; its `?slide=` entry is replaced with the record's route, so Back goes
// to the list. A verb panel with no route (approval, task) rises as a sheet.
const narrow = useMediaQuery("(max-width: 767.98px)");
const router = useRouter();
const { buildOrgPath } = useOrgNavigation();
function phonePage(p: { type: string; id: string }, index: number): string | null {
  if (!narrow.value || index !== 0) return null;
  const d = phoneDestination(p.type, p.id, 1);
  return d.kind === "page" ? d.path : null;
}
watch(
  () => [stack.value.map((p) => `${p.type}:${p.id}`).join("/"), narrow.value] as const,
  () => {
    if (!import.meta.client || stack.value.length !== 1) return;
    const path = phonePage(stack.value[0]!, 0);
    if (path) void router.replace(buildOrgPath(path));
  },
  { immediate: true },
);
const asSheet = (type: string) => narrow.value && !!getPanelEntry(type)?.sheet;
const flips = useSlideOverFlips();
const { count: trapSuspend } = useSlideOverFocusTrapSuspend();

// ── Inspector ────────────────────────────────────────────────────────────────
// From 1280px (`useWidthClass().inspector`) the stack docks beside the list:
// no scrim, no focus trap, no `aria-modal`, no scroll lock. The page makes
// room through `--inspector-pad` on <html> (read by the layout's chrome and by
// the dock, which is teleported to <body> and so inherits nothing from the
// layout). A fullscreen panel keeps the modal stack at any width. Dragging a
// window across 1280 switches it live, open or not.
const { inspector: inspectorWidth } = useWidthClass();
const fullscreenPanels = useSlideOverFullscreenPanels();
const docked = computed(
  () => inspectorWidth.value && Object.keys(fullscreenPanels.value).length === 0
);
const dockedOpen = useSlideOverDocked();
// The docked Assistant takes the same column (useAssistantColumn), so the page
// makes the same room for it.
const assistantColumn = useAssistantColumn();
watchEffect(() => {
  dockedOpen.value = docked.value && depth.value > 0;
});
watchEffect(() => {
  if (!import.meta.client) return;
  document.documentElement.style.setProperty(
    "--inspector-pad",
    dockedOpen.value || assistantColumn.value ? `calc(${INSPECTOR_WIDTH} + ${INSPECTOR_GAP})` : "0px"
  );
});
const stackRootEl = useTemplateRef<HTMLElement>("stackRootEl");

const SPRING_EASE_FN = "var(--spring)";
const ANIM_MS = 400;
// Reduced motion swaps the slide for a fade (plan-apple-platform-direction
// session 3). Reactive, so turning the setting on mid-session takes effect.
const motionPreference = usePreferredReducedMotion();
const reduced = computed(() => motionPreference.value === "reduce");
const FADE = `${DURATION.fade}ms ease`;
const animMs = () => (reduced.value ? DURATION.fade : ANIM_MS);
// One macrotask after mount, then flip `visible` so the closed pose paints
// first and the CSS transition has something to interpolate from.
const SETTLE_MS = 16;

type PanelComponent = NonNullable<ReturnType<typeof getPanelComponent>>;

type RenderedPanel = {
  key: string;
  type: string;
  id: string;
  mode?: string;
  component: PanelComponent;
  visible: boolean;
  leaving: boolean;
  /** One-shot FLIP source consumed when this panel enters the rendered list. */
  flipFrom: FlipFromPayload | null;
};

const rendered = ref<RenderedPanel[]>([]);
const enterTimers = new Map<string, ReturnType<typeof setTimeout>>();
const leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function panelKey(p: { type: string; id: string }): string {
  return `${p.type}:${p.id}`;
}

function syncRendered() {
  const next = stack.value
    .slice(0, 2)
    .map((p, i) => {
      // Going to its page on a phone: never drawn, so it does not flash.
      if (phonePage(p, i)) return null;
      const component = getPanelComponent(p.type);
      return component
        ? { type: p.type, id: p.id, mode: p.mode, component, key: panelKey(p) }
        : null;
    })
    .filter(
      (p): p is { type: string; id: string; mode: string | undefined; component: PanelComponent; key: string } =>
        p !== null
    );

  const nextKeys = new Set(next.map((p) => p.key));

  // Panels that disappeared from the stack → mark leaving + schedule unmount
  // once their slide-out finishes.
  for (let i = 0; i < rendered.value.length; i++) {
    const r = rendered.value[i]!;
    if (!nextKeys.has(r.key) && !r.leaving) {
      const et = enterTimers.get(r.key);
      if (et) {
        clearTimeout(et);
        enterTimers.delete(r.key);
      }
      r.leaving = true;
      r.visible = false;
      const t = setTimeout(() => {
        rendered.value = rendered.value.filter((x) => x.key !== r.key);
        leaveTimers.delete(r.key);
      }, animMs() + 32);
      leaveTimers.set(r.key, t);
    }
  }

  // New panels mount at the closed (off-screen-right) pose, then flip
  // `visible` on the next macrotask. FLIP-bound entries mount at the open
  // pose directly; the shell FLIPs the row clone into the #hero slot.
  for (const n of next) {
    const existing = rendered.value.find((r) => r.key === n.key);
    if (!existing) {
      const flipFrom = flips.value[n.key] ?? null;
      if (flipFrom) {
        // Consume — re-mounts (URL replay, back-nav) won't FLIP again.
        const { [n.key]: _drop, ...rest } = flips.value;
        flips.value = rest;
      }
      rendered.value.push({
        key: n.key,
        type: n.type,
        id: n.id,
        mode: n.mode,
        component: n.component,
        visible: !!flipFrom,
        leaving: false,
        flipFrom,
      });
      if (!flipFrom) {
        const t = setTimeout(() => {
          const found = rendered.value.find((r) => r.key === n.key);
          if (found) found.visible = true;
          enterTimers.delete(n.key);
        }, SETTLE_MS);
        enterTimers.set(n.key, t);
      }
    } else if (existing.leaving) {
      // Resurrected before the unmount timer fired — cancel leave.
      const lt = leaveTimers.get(n.key);
      if (lt) {
        clearTimeout(lt);
        leaveTimers.delete(n.key);
      }
      existing.leaving = false;
      existing.visible = true;
    }
  }

  // Reorder so non-leaving entries follow the stack order; leaving entries
  // hang at the end with z-index 3 so they paint over the settled top.
  const settledOrdered = next
    .map((n) => rendered.value.find((r) => r.key === n.key))
    .filter((r): r is RenderedPanel => !!r);
  const leaving = rendered.value.filter((r) => r.leaving);
  rendered.value = [...settledOrdered, ...leaving];
}

// Fire for id/mode/length changes, not unrelated query churn.
watch(
  () => stack.value.map((p) => `${p.type}:${p.id}:${p.mode ?? ""}`).join("/"),
  () => syncRendered(),
  { immediate: true }
);

const renderable = computed(() => {
  const settled = rendered.value.filter((r) => !r.leaving);
  const settledKeys = settled.map((r) => r.key);
  const topKey = settledKeys[settledKeys.length - 1];
  return rendered.value.map((r) => {
    const isTop = r.key === topKey && !r.leaving;
    const inSettled = settledKeys.includes(r.key);
    let pose: Record<string, string | number>;
    if (reduced.value) {
      // In place: arriving and leaving panels are transparent, the top is
      // opaque, the one behind keeps its dimming.
      pose = {
        transform: "translate3d(0, 0, 0)",
        opacity: !r.visible || r.leaving ? 0 : isTop ? 1 : inSettled && !docked.value ? 0.6 : 0,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.18)",
        zIndex: !r.visible || r.leaving ? 3 : isTop ? 2 : 1,
        ...(!isTop && docked.value ? { pointerEvents: "none" } : {}),
      };
    } else if (!r.visible) {
      pose = {
        transform: "translate3d(100%, 0, 0)",
        opacity: 1,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.18)",
        zIndex: 3,
      };
    } else if (isTop) {
      pose = {
        transform: "translate3d(0, 0, 0)",
        opacity: 1,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.18)",
        zIndex: 2,
      };
    } else if (inSettled && docked.value) {
      // Docked behind: the inspector pushes within its own column, so the
      // panel beneath steps a little left and fades out under the top one
      // instead of sliding over the list (the column clips it).
      pose = {
        transform: "translate3d(-6%, 0, 0)",
        opacity: 0,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.12)",
        zIndex: 1,
        pointerEvents: "none",
      };
    } else if (inSettled) {
      pose = {
        transform: "translate3d(-20%, 0, 0) scale(0.96)",
        opacity: 0.6,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.12)",
        zIndex: 1,
      };
    } else {
      pose = {
        transform: "translate3d(100%, 0, 0)",
        opacity: 1,
        boxShadow: "-12px 0 24px -8px rgb(0 0 0 / 0.18)",
        zIndex: 3,
      };
    }
    // A sheet rises from the bottom and steps back in place, not to the side.
    const sheet = asSheet(r.type);
    if (sheet && !reduced.value) {
      pose = {
        ...pose,
        transform: String(pose.transform)
          .replace("translate3d(100%, 0, 0)", "translate3d(0, 100%, 0)")
          .replace("translate3d(-20%, 0, 0) ", ""),
        boxShadow: "0 -12px 24px -8px rgb(0 0 0 / 0.18)",
      };
    }
    return {
      key: r.key,
      type: r.type,
      id: r.id,
      mode: r.mode,
      component: r.component,
      flipFrom: r.flipFrom,
      isTop,
      sheet,
      style: {
        ...pose,
        transition: reduced.value
          ? `opacity ${FADE}`
          : `transform ${ANIM_MS}ms ${SPRING_EASE_FN}, opacity ${ANIM_MS}ms ${SPRING_EASE_FN}, box-shadow ${ANIM_MS}ms ${SPRING_EASE_FN}`,
      },
    };
  });
});

// Backdrop — same mounted/visible pair as the panels so fade-out has a
// starting frame.
const backdropMounted = ref(false);
const backdropVisible = ref(false);
let backdropLeaveTimer: ReturnType<typeof setTimeout> | null = null;
let backdropEnterTimer: ReturnType<typeof setTimeout> | null = null;

const settledDepth = computed(() => rendered.value.filter((r) => !r.leaving).length);

watch(
  settledDepth,
  (d) => {
    if (d > 0) {
      if (backdropLeaveTimer) {
        clearTimeout(backdropLeaveTimer);
        backdropLeaveTimer = null;
      }
      backdropMounted.value = true;
      if (backdropEnterTimer) clearTimeout(backdropEnterTimer);
      backdropEnterTimer = setTimeout(() => {
        backdropVisible.value = true;
        backdropEnterTimer = null;
      }, SETTLE_MS);
    } else if (backdropMounted.value) {
      if (backdropEnterTimer) {
        clearTimeout(backdropEnterTimer);
        backdropEnterTimer = null;
      }
      backdropVisible.value = false;
      backdropLeaveTimer = setTimeout(() => {
        backdropMounted.value = false;
        backdropLeaveTimer = null;
      }, animMs() + 32);
    }
  },
  { immediate: true }
);

const backdropStyle = computed(() => ({
  // Docked: no scrim. The element stays mounted so a window narrowed below
  // 1280 fades it back in rather than snapping it on.
  opacity: backdropVisible.value && !docked.value ? 1 : 0,
  pointerEvents: docked.value ? ("none" as const) : undefined,
  background: settledDepth.value >= 2 ? "rgb(0 0 0 / 0.5)" : "rgb(0 0 0 / 0.35)",
  transition: reduced.value
    ? `opacity ${FADE}, background ${FADE}`
    : `opacity ${ANIM_MS}ms ${SPRING_EASE_FN}, background ${ANIM_MS}ms ${SPRING_EASE_FN}`,
}));

// Body scroll lock bound to the URL-driven depth (not rendered depth) so it
// releases the moment the user pops, not after the slide-out.
const scrollLocked = import.meta.client ? useScrollLock(document.body) : ref(false);
watchEffect(() => {
  // Docked, the list beside the inspector has to keep scrolling.
  scrollLocked.value = depth.value > 0 && !docked.value;
});

// ── Focus return ─────────────────────────────────────────────────────────────
// When the stack empties, focus goes back to the control that opened it (the
// row), not <body>, so a keyboard user carries on down the list. The opener is
// the last control pressed outside the stack before the bottom panel changed:
// a click on a link row does not focus it in every browser, so the press is
// read from the pointer and key events, not from `activeElement` alone. A
// docked inspector re-pointed from the list takes the new row as its opener.
// A deep link has none, and focus stays where it is.
//
// Lists re-render while a panel is open (the request board does on close), so
// the opener is also remembered by what finds it again: its link, or the row's
// `data-flip-id`.
const OPENER_SELECTOR =
  'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
let lastPressed: Element | null = null;
let opener: { el: HTMLElement; selector: string | null } | null = null;

function notePress(event: Event) {
  const target = event.target;
  if (target instanceof Element && !stackRootEl.value?.contains(target)) lastPressed = target;
}

function selectorFor(el: HTMLElement): string | null {
  const href = el.getAttribute("href");
  if (el.tagName === "A" && href) return `a[href="${CSS.escape(href)}"]`;
  const flipId = el.getAttribute("data-flip-id");
  if (flipId) return `[data-flip-id="${CSS.escape(flipId)}"]`;
  return null;
}

function openerFromPress(): HTMLElement | null {
  const active = document.activeElement;
  const fromFocus =
    active instanceof HTMLElement && active !== document.body && !stackRootEl.value?.contains(active)
      ? active
      : null;
  const fromPress = lastPressed?.closest<HTMLElement>(OPENER_SELECTOR) ?? null;
  return fromPress ?? fromFocus;
}

function findOpener(o: NonNullable<typeof opener>): HTMLElement | null {
  if (o.el.isConnected) return o.el;
  if (!o.selector) return null;
  const again = [...document.querySelectorAll<HTMLElement>(o.selector)].find(
    (el) => !stackRootEl.value?.contains(el)
  );
  return again ?? null;
}

watch(
  () => (stack.value[0] ? panelKey(stack.value[0]) : ""),
  (bottom, prev) => {
    if (!import.meta.client || !bottom) return;
    // A change made from inside the stack (a link in the panel) keeps the
    // row that opened the stack in the first place.
    const fresh = openerFromPress();
    if (fresh) opener = { el: fresh, selector: selectorFor(fresh) };
    else if (!prev) opener = null;
    lastPressed = null;
  }
);

function focusIsAdrift(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !!stackRootEl.value?.contains(active);
}

// A list that reloads after the close (to pick up what changed in the panel)
// may not have its row back yet, so look again for a moment. Stop as soon as
// focus lands somewhere on purpose or a panel opens.
const RETURN_WAIT_MS = 1500;
const RETURN_POLL_MS = 50;
let returnTimer: ReturnType<typeof setTimeout> | null = null;

function cancelReturn() {
  if (returnTimer) clearTimeout(returnTimer);
  returnTimer = null;
}

watch(depth, async (d) => {
  cancelReturn();
  if (!import.meta.client || d > 0 || !opener) return;
  const o = opener;
  opener = null;
  await nextTick();
  const started = Date.now();
  const attempt = () => {
    returnTimer = null;
    if (depth.value > 0 || !focusIsAdrift()) return;
    const el = findOpener(o);
    if (el) el.focus({ preventScroll: true });
    else if (Date.now() - started < RETURN_WAIT_MS) returnTimer = setTimeout(attempt, RETURN_POLL_MS);
  };
  attempt();
});

// reka's FocusScope refocuses whatever held focus when the panel mounted (or
// <body>) once the panel unmounts, after the slide-out. With the stack empty
// the return above has already placed focus. With a panel still open, focus
// that is lost, or still inside the leaving panel (reka fires this before it
// removes the node, so that focus is about to be lost), goes to the panel now
// on top, as `leaveEditor` does: the next Escape is aimed at the stack. reka's
// own return would go to what held focus when the leaving panel mounted,
// which docked is the list row, not the panel beneath.
function onUnmountAutoFocus(event: Event) {
  event.preventDefault();
  if (depth.value === 0) return;
  const leavingEl = event.target instanceof Element ? event.target : null;
  const active = document.activeElement;
  const lost = !active || active === document.body || !!leavingEl?.contains(active);
  if (!lost) return;
  const top = stackRootEl.value?.querySelector<HTMLElement>(
    ".app-slide-over-stack__panel[role] > .app-slide-over-stack__panel-inner"
  );
  if (top && top !== leavingEl) top.focus({ preventScroll: true });
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && depth.value > 0) {
    // A layer that used the key (a mention list closing) prevents it.
    // ProseMirror prevents every Escape, so an editor that did not use it
    // marks it passed (core/shared/escape-passthrough.ts).
    if (escapeClaimed(event)) return;
    // Close only from inside the stack or with nothing focused. A key aimed
    // elsewhere belongs to that layer: a dialog opened from the panel (the
    // library picker) teleports to <body> and closes itself on the same
    // Escape without preventing it, so without this one press closed both.
    // Docked, the page is live too: Escape in the list's search field belongs
    // to that field.
    const target = event.target;
    if (target instanceof Element && target !== document.body && !stackRootEl.value?.contains(target)) return;
    event.preventDefault();
    pop();
  }
}

onMounted(() => {
  if (!import.meta.client) return;
  window.addEventListener("keydown", onKeydown);
  document.addEventListener("pointerdown", notePress, true);
  document.addEventListener("keydown", notePress, true);
});

onBeforeUnmount(() => {
  if (!import.meta.client) return;
  window.removeEventListener("keydown", onKeydown);
  document.removeEventListener("pointerdown", notePress, true);
  document.removeEventListener("keydown", notePress, true);
  for (const t of enterTimers.values()) clearTimeout(t);
  for (const t of leaveTimers.values()) clearTimeout(t);
  if (backdropLeaveTimer) clearTimeout(backdropLeaveTimer);
  if (backdropEnterTimer) clearTimeout(backdropEnterTimer);
  cancelReturn();
  dockedOpen.value = false;
  document.documentElement.style.setProperty("--inspector-pad", "0px");
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="stackRootEl"
      class="app-slide-over-stack"
      :class="{ 'app-slide-over-stack--docked': docked }"
      :data-depth="depth"
      :style="{ '--inspector-w': INSPECTOR_WIDTH }"
      :aria-hidden="depth === 0 ? 'true' : null"
    >
      <!-- Shared backdrop. One element; opacity bumps with depth so a second
           push deepens the dim instead of stacking layers. -->
      <div
        v-if="backdropMounted"
        class="app-slide-over-stack__backdrop mat-blur-scrim"
        :style="backdropStyle"
        @click="pop()"
      />

      <!-- Panel layer. Full visual pose rides on inline style; the CSS class
           only declares position + base styling. No Vue <Transition>. -->
      <div class="app-slide-over-stack__panels">
        <div
          v-for="panel in renderable"
          :key="panel.key"
          class="app-slide-over-stack__panel"
          :class="{ 'app-slide-over-stack__panel--sheet': panel.sheet }"
          :style="panel.style"
          :role="panel.isTop ? (docked ? 'complementary' : 'dialog') : undefined"
          :aria-modal="panel.isTop && !docked ? 'true' : undefined"
          :aria-label="panel.isTop && docked ? 'Inspector' : undefined"
          :aria-hidden="!panel.isTop && docked ? 'true' : undefined"
        >
          <FocusScope
            :trapped="panel.isTop && trapSuspend === 0 && !docked"
            :loop="true"
            as-child
            @unmount-auto-focus="onUnmountAutoFocus"
          >
            <div class="app-slide-over-stack__panel-inner" tabindex="-1" data-escape-home>
              <component
                :is="panel.component"
                :id="panel.id"
                :mode="panel.mode"
                :flip-from="panel.flipFrom"
                @close="pop()"
              />
            </div>
          </FocusScope>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.app-slide-over-stack {
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
}

/* Stays mounted at depth 0 so a leaving panel can finish its translate-out.
 * pointer-events on the wrapper is `none` (panels + backdrop re-enable
 * themselves), so the page underneath stays interactive. */

.app-slide-over-stack__backdrop {
  position: absolute;
  inset: 0;
  /* Accent-tinted blurred backdrop — radial wash toward the panel side +
   * blur over the page beneath, so the app reads as "behind glass" when a
   * slide-over is open instead of just dimmed-out. Accent comes from the
   * earnest-ui.css --app-accent-* system. */
  background:
    radial-gradient(
      ellipse 60% 80% at 80% 50%,
      hsl(var(--app-accent-h, 220) 50% 30% / 0.28) 0%,
      transparent 80%
    ),
    rgb(0 0 0 / 0.35);
  pointer-events: auto;
  opacity: 0;
}
.dark .app-slide-over-stack__backdrop {
  background:
    radial-gradient(
      ellipse 60% 80% at 80% 50%,
      hsl(var(--app-accent-h, 220) 50% 50% / 0.2) 0%,
      transparent 80%
    ),
    rgb(0 0 0 / 0.55);
}
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  .app-slide-over-stack__backdrop {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: rgb(0 0 0 / 0.5);
  }
}

.app-slide-over-stack__panels {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.app-slide-over-stack__panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  max-width: 100vw;
  background: var(--background);
  pointer-events: auto;
  will-change: transform, opacity;
  /* Closed pose — overridden by the reactive inline transform on every
   * render. Safety net during SSR / hydration. */
  transform: translate3d(100%, 0, 0);
}

.app-slide-over-stack__panel-inner {
  /* Focusable only as the place an editor's Escape leaves focus
   * (leaveEditor in core/shared/escape-passthrough.ts); no ring on a surface. */
  outline: none;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* Phone sheet (approval, task): from the bottom, the page's top still showing. */
.app-slide-over-stack__panel--sheet {
  top: 8dvh;
  left: 0;
  max-width: none;
  border-radius: 1rem 1rem 0 0;
  overflow: hidden;
  transform: translate3d(0, 100%, 0);
}

/* Desktop: right-anchored sheet at max-w-2xl. Mobile: full width so the
 * push feels like iOS view navigation. */
@media (min-width: 640px) {
  .app-slide-over-stack__panel {
    max-width: 42rem;
  }
  .app-slide-over-stack__panel.app-slide-over-stack__panel--sheet {
    max-width: none;
  }

  /* Fullscreen shell host — the surface inside owns its chrome and would be
   * crushed by the 42rem column. The shell sets `data-fullscreen`; lift the
   * cap via :has() so the panel spreads to the viewport. */
  .app-slide-over-stack__panel:has(
      > .app-slide-over-stack__panel-inner .app-slide-over-shell[data-fullscreen]
    ) {
    max-width: 100vw;
  }
}

/* ── Inspector (session 8) ────────────────────────────────────────────────
 * ≥1280px: the panel is a column of `--inspector-w` down the right edge, and
 * the panel layer clips to that column (plus room for its left shadow) so a
 * panel stepping behind on a push never paints over the live list. Gated on
 * the class the script sets, not a media query, because a fullscreen panel
 * keeps the modal layout at this width too. */
.app-slide-over-stack--docked .app-slide-over-stack__panels {
  clip-path: inset(0 0 0 calc(100% - var(--inspector-w) - 40px));
}
.app-slide-over-stack--docked .app-slide-over-stack__panel {
  width: var(--inspector-w);
  max-width: var(--inspector-w);
}

/* Increase Contrast: the panel shares the page's ground, so its soft shadow is
 * the only edge; draw one, as glass panes get (`--lg-edge-contrast`). */
@media (prefers-contrast: more) {
  .app-slide-over-stack__panel:not(.app-slide-over-stack__panel--sheet) {
    border-left: 1px solid color-mix(in srgb, var(--theme-text-primary) 55%, transparent);
  }
}
</style>
