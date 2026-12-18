/**
 * Edge refraction for floating regular and clear glass (`.lg`, never
 * `.lg--thick`: it would bend text being read). Chromium only: an SVG
 * displacement map, drawn on a canvas for the pane's size, bends the backdrop at
 * the rim; Safari and Firefox keep the blur. One `<filter>` per size lives in a
 * shared hidden <svg>; the pane's `backdrop-filter` is set inline to
 * `url(#id) blur() saturate() brightness()` from the same tokens `.lg` uses.
 *
 * Only on mouse devices (`(hover: hover) and (pointer: fine)`); touch keeps the
 * plain blur. Only when Glass is Full. Off, and the inline filter removed, under Reduce
 * Transparency, Increase Contrast, Solid glass, `html.lite` and Simple glass
 * (inline style would otherwise beat the CSS fallbacks). `paused` (the rail
 * while it magnifies, its width changes every frame) also falls back to the
 * plain blur and returns once it settles.
 */
import { onBeforeUnmount, onMounted, watch, type Ref } from "vue";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Pure: Chromium family, by user agent (Safari and Firefox do not apply SVG filters to backdrops). */
export function isChromiumUA(ua: string): boolean {
  return /Chrome\/|Chromium\//.test(ua);
}

/** Pure: a mouse-like device (hover and a fine pointer). Touch keeps the plain blur. */
export function hasFinePointer(media: (q: string) => boolean): boolean {
  return media("(hover: hover) and (pointer: fine)");
}

/** Pure: may this document bend the backdrop? */
export function lensOff(root: HTMLElement, media: (q: string) => boolean): boolean {
  return (
    root.dataset.glass !== "full" ||
    root.hasAttribute("data-a11y-solid") ||
    root.classList.contains("lite") ||
    media("(prefers-reduced-transparency: reduce)") ||
    media("(prefers-contrast: more)")
  );
}

/** Pure: the pane's rounded-rect size key, radius and edge depth. */
export function lensGeometry(w: number, h: number) {
  return { key: `${w}x${h}`, radius: Math.min(h / 2, w / 2), edge: Math.min(16, h / 2), scale: Math.round(h * 0.55) };
}

function lensMap(w: number, h: number, r: number, edge: number): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const im = ctx.createImageData(w, h);
  const d = im.data;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const px = i + 0.5 - w / 2;
      const py = j + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r);
      const qy = Math.abs(py) - (h / 2 - r);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = Math.min(Math.max(qx, qy), 0);
      const dist = r - (outside + inside);
      let nx: number;
      let ny: number;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy) || 1;
        nx = (qx / l) * Math.sign(px);
        ny = (qy / l) * Math.sign(py);
      } else if (qx > qy) {
        nx = Math.sign(px);
        ny = 0;
      } else {
        nx = 0;
        ny = Math.sign(py);
      }
      const t = Math.max(0, 1 - dist / edge);
      const k = t * t;
      const o = (j * w + i) * 4;
      d[o] = 128 - nx * k * 127;
      d[o + 1] = 128 - ny * k * 127;
      d[o + 2] = 128;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  return c.toDataURL();
}

let defs: SVGDefsElement | null = null;
const filters = new Map<string, string>();
let nextId = 0;

function filterFor(w: number, h: number): string {
  const g = lensGeometry(w, h);
  const known = filters.get(g.key);
  if (known) return known;
  if (!defs) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none";
    defs = document.createElementNS(SVG_NS, "defs");
    svg.appendChild(defs);
    document.body.appendChild(svg);
  }
  const id = `lg-lens-${++nextId}`;
  defs.insertAdjacentHTML(
    "beforeend",
    `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${lensMap(w, h, g.radius, g.edge)}" x="0" y="0" width="${w}" height="${h}" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${g.scale}" xChannelSelector="R" yChannelSelector="G"/></filter>`,
  );
  filters.set(g.key, id);
  return id;
}

/**
 * Call `cb` when Reduce Transparency or Increase Contrast is switched while the
 * page is open. The CSS fallbacks follow at once, but an inline style a
 * composable wrote does not. Returns the cleanup.
 */
export function onGlassQueryChange(cb: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const lists = ["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)"].map((q) =>
    window.matchMedia(q),
  );
  for (const l of lists) l.addEventListener?.("change", cb);
  return () => {
    for (const l of lists) l.removeEventListener?.("change", cb);
  };
}

export function useGlassLens(el: Ref<HTMLElement | null>, options: { paused?: () => boolean } = {}) {
  let frame = 0;
  let resize: ResizeObserver | null = null;
  let mutate: MutationObserver | null = null;
  let unQuery: (() => void) | null = null;
  const matches = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;

  function clear(pane: HTMLElement) {
    pane.style.removeProperty("backdrop-filter");
    pane.style.removeProperty("-webkit-backdrop-filter");
  }

  function update() {
    frame = 0;
    const pane = el.value;
    if (!pane) return;
    if (
      !isChromiumUA(navigator.userAgent) ||
      !hasFinePointer(matches) ||
      pane.classList.contains("lg--thick") ||
      lensOff(document.documentElement, matches) ||
      options.paused?.()
    ) {
      return clear(pane);
    }
    const w = Math.round(pane.offsetWidth);
    const h = Math.round(pane.offsetHeight);
    if (!w || !h) return;
    const id = filterFor(w, h);
    const f = `url(#${id}) blur(var(--lg-blur)) saturate(var(--lg-saturate)) brightness(var(--lg-brightness))`;
    pane.style.setProperty("backdrop-filter", f);
    pane.style.setProperty("-webkit-backdrop-filter", f);
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  onMounted(() => {
    if (!isChromiumUA(navigator.userAgent)) return;
    if (el.value) {
      resize = new ResizeObserver(schedule);
      resize.observe(el.value);
    }
    mutate = new MutationObserver(schedule);
    mutate.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-glass", "data-a11y-solid", "class"],
    });
    unQuery = onGlassQueryChange(schedule);
    schedule();
  });
  if (options.paused) watch(options.paused, schedule);
  onBeforeUnmount(() => {
    resize?.disconnect();
    mutate?.disconnect();
    unQuery?.();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (el.value) clear(el.value);
  });

  return { refresh: schedule };
}
