/**
 * Draws the icons at the foot of the board's emails from Iconify's Lucide set:
 * `npx tsx scripts/build-email-icons.ts`. PNG because Gmail and Outlook do not draw SVG. 66px, shown at 22,
 * on no background: the grey reads on white and on a page a mail app has darkened.
 * Add an icon here and in core/shared/email/quick-links.ts. Output: public/images/email/<name>.png
 */
import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const ICONS = { request: "wrench", meetings: "calendar-days", documents: "folder-open", payments: "credit-card" };
const OUT = "public/images/email";

await mkdir(OUT, { recursive: true });
for (const [name, icon] of Object.entries(ICONS)) {
  const res = await fetch(`https://api.iconify.design/lucide/${icon}.svg`);
  const svg = await res.text();
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1];
  if (!res.ok || !inner) throw new Error(`No icon lucide:${icon}`);
  const drawn = `<svg xmlns="http://www.w3.org/2000/svg" width="66" height="66" viewBox="0 0 24 24" color="#757575">${inner}</svg>`;
  await sharp(Buffer.from(drawn)).png({ compressionLevel: 9 }).toFile(`${OUT}/${name}.png`);
  console.log(`${OUT}/${name}.png`);
}
