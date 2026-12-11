/**
 * The photos inside rich text (a request's description), and the same HTML with
 * each <img> made a button that says which photo it opens
 * (docs/plan-ux-rollout.md W1.4: the photos viewer sheet).
 *
 * String work, not a DOM: the description renders through v-html, and this runs
 * before it does, on the server too.
 */
export interface HtmlPhoto {
  src: string;
  alt: string;
}

const IMG = /<img\b([^>]*)>/gi;
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[2] ?? m[3] ?? "") : "";
};

export function photosInHtml(html: string | null | undefined): { html: string; photos: HtmlPhoto[] } {
  const photos: HtmlPhoto[] = [];
  if (!html) return { html: "", photos };
  const out = html.replace(IMG, (whole, attrs: string) => {
    const src = attr(attrs, "src");
    if (!src) return whole;
    const i = photos.length;
    const alt = attr(attrs, "alt");
    photos.push({ src, alt });
    const label = `Open photo ${i + 1}${alt ? `: ${alt.replace(/"/g, "&quot;")}` : ""}`;
    // Drop any tabindex/role the author's HTML carried, then add ours.
    const rest = attrs.replace(/\s(tabindex|role|data-photo-index|aria-label)\s*=\s*("[^"]*"|'[^']*')/gi, "").replace(/\/\s*$/, "");
    return `<img${rest} data-photo-index="${i}" tabindex="0" role="button" aria-label="${label}">`;
  });
  return { html: out, photos };
}
