/**
 * Draws the round icon buttons at the foot of the board's emails from Iconify's Lucide set:
 * `npx tsx scripts/build-email-icons.ts`. PNG because Gmail and Outlook do not draw SVG. 88px, shown at 44.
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
  const button = `<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88" viewBox="0 0 44 44"><circle cx="22" cy="22" r="21.25" fill="#ffffff" stroke="#8a8a8a" stroke-width="1"/><g transform="translate(12.5 12.5) scale(0.7917)" color="#333333">${inner}</g></svg>`;
  await sharp(Buffer.from(button)).png({ compressionLevel: 9 }).toFile(`${OUT}/${name}.png`);
  console.log(`${OUT}/${name}.png`);
}
