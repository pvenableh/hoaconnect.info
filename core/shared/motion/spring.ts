/**
 * A damped spring, solved in closed form — the one spring the workspace uses
 * where motion is driven from script (home plan, "Springs, not curves").
 *
 * Parameters are SwiftUI's: `response` is the period of the undamped spring in
 * seconds (how quick it feels), `damping` the damping fraction (1 = critically
 * damped, no overshoot; below 1 it overshoots and settles; above 1 it creeps).
 * `velocity` is the initial velocity in progress units per second: a release
 * speed in px/s divided by the distance left, so a fast throw keeps its speed.
 *
 * One solver, three outputs: `at(t)` for anything that ticks, `springEase` for
 * GSAP (a function ease, no plugin) and `springLinear` for CSS transitions and
 * WAAPI (a sampled `linear()` string). Where `linear()` is unsupported, the
 * `EASING.spring*` cubic-béziers in ./index stay the fallback.
 */

export interface SpringOptions {
  /** Seconds: the period of the undamped oscillation. */
  response: number;
  /** Damping fraction: < 1 underdamped, 1 critical, > 1 overdamped. */
  damping: number;
  /** Initial velocity, progress units per second. Default 0. */
  velocity?: number;
}

export interface Spring {
  /** Progress at `t` seconds: 0 at t = 0, heading for 1, may overshoot when damping < 1. */
  at: (t: number) => number;
  /** Seconds until the spring has settled (|1 − progress| < 0.001 and nearly still). */
  duration: number;
}

export const SPRING = {
  snappy: { response: 0.35, damping: 0.86 },
  smooth: { response: 0.5, damping: 1 },
  lift: { response: 0.3, damping: 0.7 },
} as const satisfies Record<string, SpringOptions>;

export type SpringName = keyof typeof SPRING;

const SETTLE_EPS = 0.001;
const SETTLE_VELOCITY = 0.01; // progress units per second
const SETTLE_STEP = 1 / 600; // seconds
const SETTLE_MAX = 10; // seconds; a spring this slow is a mistake, not a design

/** Displacement from rest, x(t) = 1 − progress, with x(0) = 1 and x'(0) = −velocity. */
function displacement({ response, damping, velocity = 0 }: SpringOptions): (t: number) => number {
  const w0 = (2 * Math.PI) / Math.max(response, 0.01);
  const zeta = Math.max(damping, 0);
  const v0 = -velocity;
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const b = (zeta * w0 + v0) / wd;
    return (t) => Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + b * Math.sin(wd * t));
  }
  if (zeta === 1) {
    const b = v0 + w0;
    return (t) => Math.exp(-w0 * t) * (1 + b * t);
  }
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - root);
  const r2 = -w0 * (zeta + root);
  const c2 = (v0 - r1) / (r2 - r1);
  const c1 = 1 - c2;
  return (t) => c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
}

export function spring(opts: SpringOptions): Spring {
  const x = displacement(opts);
  const at = (t: number) => (t <= 0 ? 0 : 1 - x(t));
  // The last step at which the spring was still moving or still away from rest.
  let last = 0;
  let prev = x(0);
  for (let t = SETTLE_STEP; t <= SETTLE_MAX; t += SETTLE_STEP) {
    const cur = x(t);
    const speed = Math.abs(cur - prev) / SETTLE_STEP;
    if (Math.abs(cur) >= SETTLE_EPS || speed >= SETTLE_VELOCITY) last = t;
    prev = cur;
  }
  return { at, duration: Math.min(SETTLE_MAX, last + SETTLE_STEP) };
}

/** A GSAP ease: normalised time 0..1 over the settle duration → progress, exactly 0 and 1 at the ends. */
export function springEase(opts: SpringOptions): (p: number) => number {
  const { at, duration } = spring(opts);
  return (p) => (p <= 0 ? 0 : p >= 1 ? 1 : at(p * duration));
}

function round4(n: number): number {
  const r = Math.round(n * 10000) / 10000;
  return r === 0 ? 0 : r; // no "-0"
}

/** A CSS `linear(…)` easing sampled from the spring, and its settle duration in ms. */
export function springLinear(opts: SpringOptions, samples = 60): { easing: string; duration: number } {
  const { at, duration } = spring(opts);
  const n = Math.max(2, Math.round(samples));
  const points: number[] = [0];
  for (let i = 1; i < n; i++) points.push(round4(at((i / n) * duration)));
  points.push(1);
  return { easing: `linear(${points.join(", ")})`, duration: Math.round(duration * 1000) };
}

/** True when the browser understands `linear()` easings. False outside a browser. */
export function supportsLinearEasing(): boolean {
  if (typeof window === "undefined" || typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
  return CSS.supports("transition-timing-function", "linear(0, 1)");
}
