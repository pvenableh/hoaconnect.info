// Solid surfaces — HOA Connect's own Reduce Transparency / Increase Contrast.
//
// iOS does not tell a page about either setting (Earnest, on an iPhone,
// 2026-11-27; HOA Connect's `public/media-probe.html` checks the same here), so
// every `@media (prefers-reduced-transparency: reduce)` and
// `@media (prefers-contrast: more)` rule is dead there. The switch sets
// `data-a11y-solid` on <html>, and core/build/postcss-solid-surfaces.ts copies
// each of those rules behind the attribute at build time, so turning it on
// gives what the system settings would: no blur, opaque surfaces, drawn edges.
//
// Shared by the composable (useGlass) and the global head script in
// core/nuxt.config.ts, which stamps the attribute before first paint on every
// page — the public site included — so there is no translucent flash.

/** This device's choice. Per device, not per account: it answers the device's own settings. */
export const SOLID_SURFACES_KEY = "app-solid-surfaces";
export const SOLID_SURFACES_ATTR = "data-a11y-solid";

/**
 * Glass (Liquid Glass v2, P2): Full, Simple or Solid, per device. Solid is the
 * old "Solid surfaces" switch and sets the same attribute, so every fallback
 * keeps working. The old key, when "on", reads as Solid.
 *   full    blur, the moving light, refraction
 *   simple  blur only; the light at rest, no refraction
 *   solid   opaque surfaces, drawn edges
 */
export const GLASS_KEY = "app-glass";
export const GLASS_ATTR = "data-glass";
export const GLASS_MODES = ["full", "simple", "solid"] as const;
export type GlassMode = (typeof GLASS_MODES)[number];
export const isGlassMode = (v: unknown): v is GlassMode => v === "full" || v === "simple" || v === "solid";

/** The device-weakness test, repeated in the head script (keep in step with core/shared/motion/lite.ts). */
export interface GlassSignals {
  stored?: string | null;
  legacySolid?: string | null;
  lite?: boolean;
}

/** This device's glass: its own choice, else the old switch, else Solid on a weak device, else Full. */
export function resolveGlass({ stored, legacySolid, lite }: GlassSignals): GlassMode {
  if (isGlassMode(stored)) return stored;
  if (legacySolid === "on") return "solid";
  return lite ? "solid" : "full";
}

/** Inlined into <head>; tiny and dependency-free. Stamps data-glass, and data-a11y-solid for Solid. */
export const GLASS_PREPAINT_SCRIPT = `(function(){try{var d=document.documentElement,n=navigator,s=localStorage.getItem('${GLASS_KEY}'),m=(s==='full'||s==='simple'||s==='solid')?s:(localStorage.getItem('${SOLID_SURFACES_KEY}')==='on'?'solid':((n.deviceMemory>0&&n.deviceMemory<=2)||(n.hardwareConcurrency>0&&n.hardwareConcurrency<=4)?'solid':'full'));d.setAttribute('${GLASS_ATTR}',m);if(m==='solid')d.setAttribute('${SOLID_SURFACES_ATTR}','');try{if(localStorage.getItem('app-adapt')==='off')d.setAttribute('data-adapt','off');}catch(e){}}catch(e){}})();`;
