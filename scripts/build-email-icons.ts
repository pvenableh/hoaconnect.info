/**
 * Draws the icons at the foot of the board's emails from Iconify (Lucide, and Remix for the social sites):
 * `npx tsx scripts/build-email-icons.ts`. PNG because Gmail and Outlook do not draw SVG. 66px, shown at 16,
 * on no background: the grey reads on white and on a page a mail app has darkened.
 * The page links also get a white copy (<name>-white.png), for the closing callout's dark photo.
 * Add an icon here and in core/shared/email/quick-links.ts (or social-links.ts). Output: public/images/email/<name>.png
 */
import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const ICONS = {
  request: "lucide/wrench", meetings: "lucide/calendar-days", documents: "lucide/folder-open", payments: "lucide/credit-card",
  facebook: "ri/facebook-line", instagram: "ri/instagram-line", x: "ri/twitter-x-line", linkedin: "ri/linkedin-line", youtube: "ri/youtube-line",
};
/** Drawn inside the callout, on a dark ground. */
const ON_DARK = new Set(["request", "meetings", "documents", "payments"]);
const OUT = "public/images/email";

await mkdir(OUT, { recursive: true });
for (const [name, icon] of Object.entries(ICONS)) {
  const res = await fetch(`https://api.iconify.design/${icon}.svg`);
  const svg = await res.text();
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1];
  if (!res.ok || !inner) throw new Error(`No icon ${icon}`);
  for (const [file, color] of [[name, "#757575"], ...(ON_DARK.has(name) ? [[`${name}-white`, "#ffffff"]] : [])]) {
    const drawn = `<svg xmlns="http://www.w3.org/2000/svg" width="66" height="66" viewBox="0 0 24 24" color="${color}">${inner}</svg>`;
    await sharp(Buffer.from(drawn)).png({ compressionLevel: 9 }).toFile(`${OUT}/${file}.png`);
    console.log(`${OUT}/${file}.png`);
  }
}
