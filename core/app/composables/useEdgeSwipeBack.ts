// Drag from the left edge to go back, on a phone — the page follows the finger.
//
// As on iOS: the top bar and the app pill stay where they are, and the page
// under them (its large title, its strip and its content: whatever carries
// `data-swipe-follows`, app/layouts/auth.vue) moves with the finger. Let go past
// a third of the screen, or flick, and it slides the rest of the way out and the
// page behind arrives from the left; short of that it springs back.
//
// WHERE IT GOES (core/shared/nav/edge-swipe.ts `swipeTarget`): the page's own
// way back, which the top bar's back capsule shows (useBackTarget: one level
// up), through history when that is the entry behind this one; with no back
// target, the browser's Back, as before. Either way the route middleware's
// direction stack sees a pop.
//
// WHERE IT RUNS (`edgeSwipeAllowed`): a phone held by a finger. Not on iPhone or
// iPad: Safari and installed iOS web apps both have their own edge swipe, which
// a page cannot turn off, so ours would run alongside it and go back twice. Not
// in another installed web app, for the same reason. Not under reduced motion:
// the gesture is the animation, and Back is still there.
//
// IT STAYS OUT OF THE WAY: it starts only within EDGE_PX of the left edge, not
// inside something that scrolls sideways (a table, a carousel, a strip), not
// while a sheet, dialog or slide-over is open, and it gives the touch back to
// the page the moment the drag reads as up/down. Only once it has claimed a
// sideways drag does it stop the page scrolling (a non-passive touchmove,
// attached for that touch alone, so every other touch keeps the fast path).

import { DURATION, prefersReducedMotion, transition as motionTransition } from "#core/shared/motion";
import {
  EDGE_PX,
  EDGE_SWIPE_STATE,
  dragAxis,
  edgeSwipeAllowed,
  shouldCommit,
  swipeTarget,
  type SwipeTarget,
} from "#core/shared/nav/edge-swipe";

function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports a Mac; a Mac has no touch points.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    !!window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

/** Did this gesture start inside something the user might be scrolling sideways? */
function startedInHorizontalScroller(target: EventTarget | null): boolean {
  let el = target as HTMLElement | null;
  while (el && el !== document.body) {
    if (el.scrollWidth > el.clientWidth + 4) {
      const overflow = getComputedStyle(el).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
    el = el.parentElement;
  }
  return false;
}

/** A sheet, dialog or slide-over is up: the edge is not the page's. */
function overlayOpen(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>('[aria-modal="true"], [data-ai-sheet], .app-slide-over-stack:not([data-depth="0"])')) {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
    return true;
  }
  return false;
}

const followers = () => [...document.querySelectorAll<HTMLElement>("[data-swipe-follows]")];
const FOLLOW_PROPS = ["transform", "transition", "opacity", "box-shadow", "will-change"] as const;

function pose(els: HTMLElement[], styles: Partial<Record<(typeof FOLLOW_PROPS)[number], string>>) {
  for (const el of els) for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v);
}
function unpose(els: HTMLElement[]) {
  for (const el of els) for (const k of FOLLOW_PROPS) el.style.removeProperty(k);
}
const SHADOW = "-10px 0 24px -12px rgb(0 0 0 / 0.25)";

export function useEdgeSwipeBack() {
  if (!import.meta.client) return;

  const router = useRouter();
  const route = useRoute();
  const nuxtApp = useNuxtApp();
  const backTarget = useBackTarget();
  const swiping = useState<boolean>(EDGE_SWIPE_STATE, () => false);
  const { isCompact, pointer } = useWidthClass();

  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;
  let axis: "x" | "y" | null = null;
  let target: SwipeTarget = null;
  let els: HTMLElement[] = [];
  let busy = false; // a commit or a spring-back is still playing
  let timers: ReturnType<typeof setTimeout>[] = [];

  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));
  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
  }

  function allowed() {
    return edgeSwipeAllowed({
      ios: isIOS(),
      standalone: isStandalone(),
      reducedMotion: prefersReducedMotion(),
      compact: isCompact.value,
      coarse: pointer.value === "coarse",
    });
  }

  function onTouchStart(e: TouchEvent) {
    if (busy || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    if (t.clientX > EDGE_PX) return;
    if (!allowed() || startedInHorizontalScroller(e.target) || overlayOpen()) return;
    target = swipeTarget(backTarget.value?.to, (window.history.state as { back?: string | null } | null)?.back);
    if (!target) return;
    els = followers();
    if (!els.length) return;
    startX = lastX = t.clientX;
    startY = t.clientY;
    lastT = e.timeStamp;
    velocity = 0;
    axis = null;
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    window.addEventListener("touchcancel", onTouchCancel);
  }

  function onTouchMove(e: TouchEvent) {
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startX;
    if (axis === null) {
      axis = dragAxis(dx, t.clientY - startY);
      if (axis === "y") return detach(); // a scroll: the page's
      if (axis === null) return;
      pose(els, { transition: "none", "will-change": "transform", "box-shadow": SHADOW });
    }
    e.preventDefault(); // ours now: no scroll under it
    const dt = e.timeStamp - lastT;
    if (dt > 0) velocity = (t.clientX - lastX) / dt;
    lastX = t.clientX;
    lastT = e.timeStamp;
    pose(els, { transform: `translate3d(${Math.max(0, dx)}px, 0, 0)` });
  }

  function onTouchEnd() {
    const claimed = axis === "x";
    detach();
    if (!claimed) return;
    const dx = lastX - startX;
    if (shouldCommit(dx, window.innerWidth, velocity)) commit();
    else springBack();
  }

  function onTouchCancel() {
    const claimed = axis === "x";
    detach();
    if (claimed) springBack();
  }

  function detach() {
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchCancel);
  }

  /** Short of the line: back to where it was, on the spring. */
  function springBack() {
    busy = true;
    const moving = els;
    pose(moving, { transition: motionTransition("transform", DURATION.panel, "spring"), transform: "translate3d(0, 0, 0)" });
    later(() => {
      unpose(moving);
      busy = false;
    }, DURATION.panel);
  }

  /** Past the line: out the rest of the way, then go; the page behind arrives on page:finish. */
  function commit() {
    busy = true;
    const moving = els;
    const go = target;
    const from = route.fullPath;
    pose(moving, {
      transition: motionTransition("transform", DURATION.base, "springOut"),
      transform: `translate3d(${window.innerWidth}px, 0, 0)`,
    });
    later(() => {
      swiping.value = true;
      let arrived = false;
      const stop = nuxtApp.hook("page:finish", () => {
        if (arrived) return;
        arrived = true;
        stop();
        arrive(moving);
      });
      if (go?.kind === "push") {
        void router.push(go.to).then((failure) => {
          if (failure && !arrived) {
            arrived = true;
            stop();
            swiping.value = false;
            springBack();
          }
        });
      } else {
        router.back();
      }
      // Nothing came (a guard said no, history had nowhere to go): bring the page back.
      later(() => {
        if (arrived) return;
        arrived = true;
        stop();
        swiping.value = false;
        if (route.fullPath === from) springBack();
        else arrive(moving);
      }, 2500);
    }, DURATION.base);
  }

  /** The page behind comes forward from a little to the left, as iOS's parallax leaves it. */
  function arrive(moving: HTMLElement[]) {
    const now = followers();
    unpose(moving);
    pose(now, { transition: "none", transform: "translate3d(-30%, 0, 0)", opacity: "0.6" });
    void now[0]?.offsetWidth; // commit the start pose
    pose(now, {
      transition: `${motionTransition("transform", DURATION.panel, "spring")}, ${motionTransition("opacity", DURATION.base, "spring")}`,
      transform: "translate3d(0, 0, 0)",
      opacity: "1",
    });
    later(() => {
      unpose(now);
      busy = false;
    }, DURATION.panel);
  }

  onMounted(() => {
    // Passive: starting a touch never blocks the browser; only a claimed drag does.
    window.addEventListener("touchstart", onTouchStart, { passive: true });
  });

  onUnmounted(() => {
    window.removeEventListener("touchstart", onTouchStart);
    detach();
    clearTimers();
    unpose(els);
  });
}
