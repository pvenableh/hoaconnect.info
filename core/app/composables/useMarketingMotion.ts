// Scroll-linked motion for the marketing page (plan §4). Every ScrollTrigger on
// the page is created here and killed here.
//
// The rules, in one place:
//   - Everything is `scrub`bed: a value tied to the scroll position, so it
//     follows the visitor's direction and runs back when they scroll up.
//   - Nothing animates because it entered the viewport. No from/fromTo on entry,
//     no stagger-in, no offsets on reveal. Content is in place and readable.
//   - Sticky is CSS (`position: sticky` on the hero and the chapters' copy
//     column); this file adds no pin.
//   - Transforms and opacity only; `will-change` is set on the few elements that
//     move, and only while the motion is on.
//   - Scrubbed tweens are linear (`ease: "none"`): the value is the scroll
//     position, so there is no curve to choose and nothing for the easing audit.
//
// Hooks in the markup:
//   .mk-progress           the two-pixel line at the top of the window
//   [data-mk-hero-title]   the headline: scales to 0.92, opacity to 0.25
//   [data-mk-hero-fade]    eyebrow, line, buttons: fade out as the page slides up
//   [data-mk-drift]        a wrapper whose first child drifts up to N px (screens)
//   [data-mk-photo]        a photograph's frame; its <img> drifts inside it
//
// Reduced motion: none of it runs (the progress line is hidden in CSS).
// Phones (under 821px): the progress line and the hero stay; screens do not drift.

/** Scroll to a section of the marketing page: smooth, or at once with reduced motion. */
export function scrollToMarketingSection(id: string) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
}

export function useMarketingMotion() {
  const { look } = useMarketingLook();

  let mm: { revert: () => void } | undefined;
  let refresh: (() => void) | undefined;
  let disposed = false;
  let stopLookWatch: (() => void) | undefined;

  onMounted(async () => {
    const [{ gsap }, { ScrollTrigger }] = await Promise.all([
      import("gsap"),
      import("gsap/ScrollTrigger"),
    ]);
    if (disposed) return;
    gsap.registerPlugin(ScrollTrigger);

    // A phone's address bar showing and hiding is not a layout change.
    ScrollTrigger.config({ ignoreMobileResize: true });

    const PHOTO_DRIFT = 28; // px each way; the image is oversized by this much
    const el = <T extends Element>(selector: string) =>
      document.querySelector<T>(selector);
    const all = <T extends Element>(selector: string) =>
      Array.from(document.querySelectorAll<T>(selector));

    mm = gsap.matchMedia();
    (mm as ReturnType<typeof gsap.matchMedia>).add(
      {
        motion: "(prefers-reduced-motion: no-preference)",
        wide: "(min-width: 821px)",
      },
      (context) => {
        const { motion, wide } = context.conditions as {
          motion: boolean;
          wide: boolean;
        };
        if (!motion) return;

        // 1. Progress line: scaleX follows the page.
        const bar = el(".mk-progress");
        if (bar) {
          gsap.set(bar, { scaleX: 0, transformOrigin: "0 50%" });
          gsap.to(bar, {
            scaleX: 1,
            ease: "none",
            scrollTrigger: { start: 0, end: "max", scrub: true },
          });
        }

        // 2. The hero holds its place (CSS sticky) while the page slides over
        // it; the headline steps back and the line and buttons fade.
        const title = el("[data-mk-hero-title]");
        const fades = all("[data-mk-hero-fade]");
        const heroScroll = {
          start: 0,
          end: () => window.innerHeight * 0.7,
          scrub: true,
          invalidateOnRefresh: true,
        };
        if (title) {
          gsap.set(title, { willChange: "transform, opacity" });
          gsap.to(title, {
            scale: 0.92,
            opacity: 0.25,
            ease: "none",
            scrollTrigger: heroScroll,
          });
        }
        if (fades.length) {
          gsap.set(fades, { willChange: "opacity" });
          gsap.to(fades, {
            opacity: 0,
            ease: "none",
            scrollTrigger: heroScroll,
          });
        }

        // 3a. Photographs drift inside their fixed frame, both directions.
        all<HTMLElement>("[data-mk-photo]").forEach((frame) => {
          const img = frame.querySelector("img");
          if (!img) return;
          gsap.set(img, { y: -PHOTO_DRIFT, willChange: "transform" });
          gsap.to(img, {
            y: PHOTO_DRIFT,
            ease: "none",
            scrollTrigger: {
              trigger: frame,
              start: "top bottom",
              end: "bottom top",
              scrub: true,
            },
          });
        });

        // 3b. Chapter screens drift a few pixels; not on a phone.
        if (wide) {
          all<HTMLElement>("[data-mk-drift]").forEach((wrap) => {
            const screen = wrap.firstElementChild;
            if (!screen) return;
            const d = Math.min(14, Number(wrap.dataset.mkDrift) || 14);
            gsap.set(screen, { y: d, willChange: "transform" });
            gsap.to(screen, {
              y: -d,
              ease: "none",
              scrollTrigger: {
                trigger: wrap,
                start: "top bottom",
                end: "bottom top",
                scrub: true,
              },
            });
          });
        }
      }
    );

    // Fonts and the look change heights; measure again, once, after each.
    refresh = () => ScrollTrigger.refresh();
    document.fonts?.ready.then(() => !disposed && refresh?.());
    stopLookWatch = watch(look, async () => {
      await nextTick();
      requestAnimationFrame(() => {
        refresh?.();
        document.fonts?.ready.then(() => !disposed && refresh?.());
      });
    });
  });

  onBeforeUnmount(() => {
    disposed = true;
    stopLookWatch?.();
    mm?.revert(); // kills every ScrollTrigger made above and clears inline styles
    mm = undefined;
    refresh = undefined;
  });
}
