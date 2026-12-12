/**
 * The two phone gates (plan-operate-first-ux §3.4), as one in-page expression.
 *
 * `pnpm check:phone` (scripts/check-phone-layout.ts, Playwright) evaluates this file
 * in each page at 375x812; it is the one place the measurement lives. In the Browser
 * pane, paste the whole file into `javascript_tool`; it returns the object below.
 *
 *   overflow     elements whose right edge passes the viewport, ignoring those inside
 *                their own horizontal scroller and the toaster
 *   firstRowTop  top of the first record row (table row, list item, record tile, a
 *                row link with data-record-row, or a mobile table card)
 *   firstContentTop  for a page with no record rows (a form, an empty state, cards):
 *                the top of its first card, form or empty state in `main`
 *   pass         overflow is empty AND (firstRowTop ?? firstContentTop) < 700
 */
(() => {
  const st = document.createElement("style");
  st.textContent =
    "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}";
  document.head.appendChild(st);

  const vw = document.documentElement.clientWidth;
  const inScroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if ((ox === "auto" || ox === "scroll") && p.scrollWidth > p.clientWidth) return true;
      // An ancestor that clips sideways and sits inside the viewport hides what overhangs it.
      if ((ox === "hidden" || ox === "clip") && p.getBoundingClientRect().right <= vw + 0.5) return true;
    }
    return false;
  };
  const skip = (el) =>
    el.closest("[data-sonner-toaster],[data-vue-sonner],.toaster,[aria-live]") ||
    getComputedStyle(el).position === "fixed" && el.getBoundingClientRect().width === 0;

  const overflow = [];
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= vw + 0.5) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    if (skip(el) || inScroller(el)) continue;
    overflow.push({
      tag: el.tagName.toLowerCase(),
      cls: String(el.className?.baseVal ?? el.className).slice(0, 60),
      text: (el.textContent || "").trim().slice(0, 30),
      right: Math.round(r.right),
    });
  }

  const rowSel = [
    "main tbody tr",
    "main [data-record-row]",
    "main [data-slot=record-tile]",
    "main .record-tile",
    "main .grouped-row",
    // A record's fields as grouped rows (AppGroupedField, plan-ux-rollout 2.9).
    "main .grouped-field",
    "main [role=row]:not([role=columnheader])",
    "main ul > li",
    "main a[href*='slide=']",
    // The home leads with its card stack (AppCardStack): the top card is the first thing to act on.
    "main .card-stack",
  ].join(",");
  // The visually first match, not the first in document order (a sheet or hidden
  // template can come earlier in the DOM than the first card on screen).
  const topmost = (sel) =>
    [...document.querySelectorAll(sel)]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
  const first = topmost(rowSel);
  const firstRowTop = first ? Math.round(first.getBoundingClientRect().top) : null;

  const contentSel = [
    "main .ios-card", "main form", "main [data-empty]", "main section", "main [class*=card]",
    "main .app-drop-target", "main .channel-row", "main .space-y-3 > *", "main [class*=rounded-xl]", "main .space-y-4 > *", "main .space-y-6 > *",
  ].join(",");
  const content = topmost(contentSel);
  const firstContentTop = content ? Math.round(content.getBoundingClientRect().top) : null;
  const gateTop = firstRowTop ?? firstContentTop;

  return {
    vw,
    scrollWidth: document.documentElement.scrollWidth,
    overflow: overflow.slice(0, 12),
    overflowCount: overflow.length,
    firstRowTop,
    firstRow: first ? first.tagName.toLowerCase() + "." + String(first.className).slice(0, 40) : null,
    firstContentTop,
    pass: overflow.length === 0 && gateTop !== null && gateTop < 700,
  };
})();
