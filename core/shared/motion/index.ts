/**
 * The workspace's motion vocabulary — one source for every curve and duration.
 *
 * The CSS twin is `core/app/assets/css/variables.css` (`--spring`, `--motion-*`,
 * …). The two must agree; `tests/shared/motion-tokens.test.ts` reads the CSS and
 * fails on any drift. Reach for the CSS custom property in a stylesheet and for
 * this module only where motion is driven from script (an inline `transition`
 * string, a Web Animations call, a timer that has to outlast an animation).
 *
 *   spring       — iOS view-controller push (Framework7's spring). Positional moves.
 *   springOut    — sheet settle: fast out, long soft landing. Things arriving.
 *   springBounce — a small overshoot. Badges, a toggle knob — never a panel.
 *   easeOutExpo  — hovers and rims: immediate, then settles.
 *   exit         — leaving. Quicker than an enter and accelerating, because
 *                  the user has already decided to go.
 *
 * Overlay motion policy (ported from Earnest): a hand-rolled overlay mounts in
 * its CLOSED pose, then flips its inline transform after one frame
 * (`afterFirstFrame`), and the compositor transition does the rest. No Vue
 * `<Transition>` for overlays — it swaps its enter classes inside a
 * requestAnimationFrame callback, which stalls in a background tab and leaves
 * the panel parked half-open. Reka-backed overlays (Dialog, Sheet, Popover…)
 * animate with tw-animate-css keyframes instead and are already compliant.
 */

export * from "./kit";
export * from "./kit-b";

import { SPRING, springLinear, type SpringName } from "./spring";

export const EASING = {
  spring: "cubic-bezier(0.36, 0.66, 0.04, 1)",
  springOut: "cubic-bezier(0.32, 0.72, 0, 1)",
  springBounce: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeOutExpo: "cubic-bezier(0.16, 1, 0.3, 1)",
  exit: "cubic-bezier(0.4, 0, 1, 1)",
} as const;

/** Milliseconds. */
export const DURATION = {
  fast: 160,
  base: 240,
  page: 300,
  panel: 460,
  /** What a slide becomes under reduced motion. The one duration that does not collapse. */
  fade: 150,
  /**
   * The Assistant's nod: from the 👍 landing on a sent message to the reply's
   * first words showing (the first chunk is held, not dropped). A script timer,
   * so reduced motion keeps the order with a shorter beat, `fade`, rather than
   * the CSS twin's 1ms (useAiChat). Tune it here.
   */
  beat: 300,
} as const;

export type EasingName = keyof typeof EASING;
export type DurationName = keyof typeof DURATION;

/** The CSS custom property each token is published as. */
export const EASING_VARS: Record<EasingName, string> = {
  spring: "--spring",
  springOut: "--spring-out",
  springBounce: "--spring-bounce",
  easeOutExpo: "--ease-out-expo",
  exit: "--ease-exit",
};

export const DURATION_VARS: Record<DurationName, string> = {
  fast: "--motion-fast",
  base: "--motion-base",
  page: "--motion-page",
  panel: "--motion-panel",
  fade: "--motion-fade",
  beat: "--motion-beat",
};

/**
 * The spring tokens (docs/plan-ux-rollout.md W0.2): each SPRING preset is
 * published in variables.css as a `linear()` curve and its settle duration,
 * inside `@supports (transition-timing-function: linear(0, 1))`, and there
 * `--spring` / `--spring-out` read them. The cubic-béziers in EASING stay the
 * fallback. `springTokenCss` is the generator; the twin test compares.
 */
export const SPRING_TOKEN_SAMPLES = 40;

export const SPRING_VARS: Record<SpringName, { easing: string; duration: string }> = {
  smooth: { easing: "--spring-smooth", duration: "--spring-smooth-ms" },
  snappy: { easing: "--spring-snappy", duration: "--spring-snappy-ms" },
  lift: { easing: "--spring-lift", duration: "--spring-lift-ms" },
};

/** Which spring each curve token points at where `linear()` is supported. */
export const EASING_SPRINGS: Partial<Record<EasingName, SpringName>> = {
  spring: "smooth",
  springOut: "snappy",
};

/** The CSS values a spring token is published with. */
export function springTokenCss(name: SpringName): { easing: string; duration: string } {
  const { easing, duration } = springLinear(SPRING[name], SPRING_TOKEN_SAMPLES);
  return { easing, duration: `${duration}ms` };
}

/** True when the user asked the OS for less motion. SSR-safe (false). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A `transition` value for script-driven motion, e.g.
 * `transition("transform", "panel", "spring")` →
 * `"transform 460ms var(--spring, cubic-bezier(...))"`. Under reduced motion it
 * returns `"none"`, so an inline style cannot sneak a spring past the media
 * query the stylesheets honour.
 */
export function transition(
  property: string,
  duration: DurationName | number = "base",
  easing: EasingName = "spring",
): string {
  if (prefersReducedMotion()) return "none";
  const ms = typeof duration === "number" ? duration : DURATION[duration];
  return `${property} ${ms}ms var(${EASING_VARS[easing]}, ${EASING[easing]})`;
}

/**
 * Run `fn` once the closed pose has painted — the second half of the overlay
 * policy above. requestAnimationFrame alone is not enough: it does not fire in
 * a background tab, so a timeout races it and whichever lands first wins.
 * Returns a cancel function.
 */
export function afterFirstFrame(fn: () => void): () => void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  const raf =
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(() => requestAnimationFrame(run))
      : null;
  const timer = setTimeout(run, 50);
  return () => {
    done = true;
    if (raf !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    clearTimeout(timer);
  };
}

/**
 * The longest `transition` on an element, delay included, in ms — 0 when it
 * has none (reduced motion flattens every duration to 1ms or `none`).
 * Parses the computed lists, which pair durations with delays by index.
 */
export function longestTransitionMs(style: Pick<CSSStyleDeclaration, "transitionDuration" | "transitionDelay">): number {
  const toMs = (v: string) => (v.trim().endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000) || 0;
  const durations = (style.transitionDuration || "0s").split(",").map(toMs);
  const delays = (style.transitionDelay || "0s").split(",").map(toMs);
  return Math.max(0, ...durations.map((d, i) => d + (delays[i % delays.length] ?? 0)));
}

/**
 * A `<Transition>` JS hook (`onEnter` / `onLeave`) that ends the phase on the
 * element's own `transitionend` — or, failing that, once its longest
 * transition has had time to run. Vue otherwise waits on `transitionend`
 * alone, and a throttled, hidden or headless tab may never deliver it: under
 * `mode="out-in"` the leaving page then never finishes leaving and the next one
 * never mounts (ported from Earnest's useDirectionalPageTransition). With no
 * transition at all it ends at once, so reduced motion swaps instantly — and
 * so does a node that is not an element.
 */
export function settleTransition(slackMs = 100) {
  return (el: Element, done: () => void) => {
    // ⚠️ The node can be a comment — an empty page root, a v-if'd placeholder.
    // getComputedStyle throws on one, and a hook that throws never calls
    // `done`, which under out-in strands the swap for good: the page area stays
    // empty through every later navigation. Nothing to animate; end now.
    if (el?.nodeType !== 1) return done();
    const longest = longestTransitionMs(getComputedStyle(el));
    if (longest <= 1) return done();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      el.removeEventListener("transitionend", onEnd);
      clearTimeout(timer);
      done();
    };
    const onEnd = (e: Event) => {
      if (e.target === el) finish();
    };
    el.addEventListener("transitionend", onEnd);
    const timer = setTimeout(finish, longest + slackMs);
  };
}
export * from "./sortable";
