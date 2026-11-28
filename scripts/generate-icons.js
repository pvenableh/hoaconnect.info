#!/usr/bin/env node
/**
 * The HOA Connect app icon: "HOA" in white on the ink square, set in Proxima Nova
 * as the header's wordmark sets it (light, uppercase, 0.1em tracking).
 *
 * Writes into public/ (served at the site root):
 *   icon-{72…512}x{…}.png   the manifest's icons (purpose any); Light from 144 up,
 *                           Regular below it, where Light's strokes go thin
 *   maskable-icon-512x512.png  the word inside the 80% safe circle
 *   apple-touch-icon.png    180, for iOS Add to Home Screen
 *   badge-72x72.png         Android's notification badge: white on transparent
 *                           (Android draws only the alpha)
 *   favicon.ico             16 and 32, Regular
 *
 * The fonts are the repo's own webfont files (core/app/assets/css/fonts), unpacked
 * from WOFF to OpenType in memory, so nothing depends on fonts installed on the
 * machine. These are the platform's icons; a community with its own icon in
 * Directus gets that one instead (manifest.webmanifest.get.ts, useOrgBranding).
 *
 *   pnpm generate-icons
 */
import { Resvg } from "@resvg/resvg-js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public");
const FONTS = path.join(ROOT, "core/app/assets/css/fonts");
const LIGHT = { file: "0f51d8b8-bda2-4557-9b56-0a4e94ab63d9.woff", family: "Proxima Nova W01 Light" };
const REGULAR = { file: "52ed7b2d-8a31-4b18-a1d5-8685608b0889.woff", family: "Proxima Nova W01 Regular" };

const INK = "#0f151d"; // --theme-text-primary (light), the app's ink
const WHITE = "#ffffff";

/** WOFF 1.0 → the SFNT it wraps (each table zlib-compressed when that saved space). */
function woffToSfnt(buf) {
  const flavor = buf.readUInt32BE(4);
  const numTables = buf.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const at = 44 + i * 20;
    const tag = buf.subarray(at, at + 4);
    const off = buf.readUInt32BE(at + 4);
    const compLen = buf.readUInt32BE(at + 8);
    const origLen = buf.readUInt32BE(at + 12);
    const checksum = buf.readUInt32BE(at + 16);
    const raw = buf.subarray(off, off + compLen);
    tables.push({ tag, checksum, data: compLen < origLen ? zlib.inflateSync(raw) : raw });
  }
  tables.sort((a, b) => Buffer.compare(a.tag, b.tag));
  let searchRange = 1;
  let entrySelector = 0;
  while (searchRange * 2 <= numTables) {
    searchRange *= 2;
    entrySelector++;
  }
  const head = Buffer.alloc(12 + 16 * numTables);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(numTables, 4);
  head.writeUInt16BE(searchRange * 16, 6);
  head.writeUInt16BE(entrySelector, 8);
  head.writeUInt16BE(numTables * 16 - searchRange * 16, 10);
  const bodies = [];
  let offset = head.length;
  tables.forEach((t, i) => {
    const at = 12 + i * 16;
    t.tag.copy(head, at);
    head.writeUInt32BE(t.checksum, at + 4);
    head.writeUInt32BE(offset, at + 8);
    head.writeUInt32BE(t.data.length, at + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    bodies.push(t.data, Buffer.alloc(pad));
    offset += t.data.length + pad;
  });
  return Buffer.concat([head, ...bodies]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hoa-icons-"));
const fontFiles = [LIGHT, REGULAR].map(({ file }) => {
  const out = path.join(tmp, file.replace(/\.woff$/, ".otf"));
  fs.writeFileSync(out, woffToSfnt(fs.readFileSync(path.join(FONTS, file))));
  return out;
});

/** The square at 1024: `share` is the type size as a share of the side. */
function svg({ font, share, ground = INK, ink = WHITE }) {
  const size = 1024 * share;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${ground ? `<rect width="1024" height="1024" fill="${ground}"/>` : ""}
  <text x="512" y="512" dominant-baseline="central" text-anchor="middle" font-family="${font.family}"
    font-size="${size}" letter-spacing="${size * 0.1}" fill="${ink}">HOA</text>
</svg>`;
}

function png(art, px) {
  return new Resvg(art, {
    fitTo: { mode: "width", value: px },
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: REGULAR.family },
  })
    .render()
    .asPng();
}

/** An ICO whose entries are PNGs (every browser since IE Vista reads them). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ px, data }, i) => {
    const at = 6 + i * 16;
    head.writeUInt8(px >= 256 ? 0 : px, at);
    head.writeUInt8(px >= 256 ? 0 : px, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

const write = (name, data) => {
  fs.writeFileSync(path.join(OUT, name), data);
  console.log(`  ${name}`);
};

fs.mkdirSync(OUT, { recursive: true });
console.log(`Writing icons to ${path.relative(ROOT, OUT)}/`);

for (const px of [72, 96, 128, 144, 152, 192, 384, 512]) {
  const font = px >= 144 ? LIGHT : REGULAR;
  write(`icon-${px}x${px}.png`, png(svg({ font, share: px >= 144 ? 0.3 : 0.32 }), px));
}
// Maskable: the platform may crop to a circle 80% across; the word stays well inside it.
write("maskable-icon-512x512.png", png(svg({ font: LIGHT, share: 0.24 }), 512));
write("apple-touch-icon.png", png(svg({ font: LIGHT, share: 0.3 }), 180));
write("badge-72x72.png", png(svg({ font: REGULAR, share: 0.34, ground: null }), 72));
write(
  "favicon.ico",
  ico([16, 32].map((px) => ({ px, data: png(svg({ font: REGULAR, share: 0.34 }), px) }))),
);

fs.rmSync(tmp, { recursive: true, force: true });
