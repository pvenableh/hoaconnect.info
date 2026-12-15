/**
 * Reads a printed QR code back, for tests: the pages of an uncompressed-by-us
 * jsPDF file into module matrices, and a matrix into its text. Byte mode,
 * error correction M, versions 1 to 12, no error correction (our matrices are
 * exact), which covers a pay link's URL.
 */
import { inflateSync } from "node:zlib";

/** Each page's content stream, in page order. */
export function pageStreams(pdf: Buffer): string[] {
  const out: string[] = [];
  const raw = pdf.toString("latin1");
  // jsPDF ends the data with \n alone: a \r before it is the data's own last byte
  // (one page in 256), and without it the page doesn't inflate.
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    let text: string;
    try {
      text = inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
    } catch {
      continue;
    }
    if (/\bBT\b/.test(text)) out.push(text);
  }
  return out;
}

export const pageCount = (pdf: Buffer): number => (pdf.toString("latin1").match(/\/Type \/Page[^s]/g) ?? []).length;

/** The filled rectangles of a page as a matrix, `size` points square; null when there are none. */
export function matrixOf(stream: string, size: number): boolean[][] | null {
  const rects = [...stream.matchAll(/(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re\s+f\b/g)].map((m) => ({
    x: Number(m[1]),
    top: Number(m[2]),
    w: Number(m[3]),
    h: Math.abs(Number(m[4])),
  }));
  if (!rects.length) return null;
  const n = Math.round(size / rects[0]!.h);
  const cell = size / n;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.max(...rects.map((r) => r.top));
  const out = Array.from({ length: n }, () => Array.from({ length: n }, () => false));
  for (const r of rects) {
    const row = Math.round((top - r.top) / cell);
    const col = Math.round((r.x - left) / cell);
    for (let c = 0; c < Math.round(r.w / cell); c += 1) out[row]![col + c] = true;
  }
  return out;
}

/** [EC codewords per block is not needed]: the data codewords of each block, level M. */
const BLOCKS_M: number[][] = [
  [16], [28], [44], [32, 32], [43, 43], [27, 27, 27, 27], [31, 31, 31, 31], [38, 38, 39, 39],
  [36, 36, 36, 37, 37], [43, 43, 43, 43, 44], [50, 51, 51, 51, 51], [36, 36, 36, 36, 36, 36, 37, 37],
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58]];
const MASKS: Array<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

export function decodeQr(m: boolean[][]): string {
  const n = m.length;
  const version = (n - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > BLOCKS_M.length) throw new Error(`Unreadable QR: ${n} modules`);

  const at: Array<[number, number]> = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const format = at.reduce((v, [r, c]) => (v << 1) | (m[r]![c] ? 1 : 0), 0) ^ 0x5412;
  if (format >> 13 !== 0) throw new Error("Expected error correction M");
  const mask = MASKS[(format >> 10) & 7]!;

  const align = ALIGN[version - 1]!;
  const last = align[align.length - 1];
  const reserved = (r: number, c: number): boolean => {
    if (r < 9 && c < 9) return true;
    if (r < 9 && c >= n - 8) return true;
    if (r >= n - 8 && c < 9) return true;
    if (r === 6 || c === 6) return true;
    if (version >= 7 && ((r < 6 && c >= n - 11) || (c < 6 && r >= n - 11))) return true;
    return align.some((ar) =>
      align.some((ac) => {
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === last) || (ar === last && ac === 6)) return false;
        return Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2;
      }),
    );
  };

  const bits: number[] = [];
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < n; i += 1) {
      const row = up ? n - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (!reserved(row, c)) bits.push((m[row]![c] ? 1 : 0) ^ (mask(row, c) ? 1 : 0));
      }
    }
    up = !up;
  }
  const words: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  const lengths = BLOCKS_M[version - 1]!;
  const blocks = lengths.map(() => [] as number[]);
  let next = 0;
  for (let i = 0; i < Math.max(...lengths); i += 1) {
    lengths.forEach((len, b) => {
      if (i < len) blocks[b]!.push(words[next++]!);
    });
  }
  const data = blocks.flat().map((w) => w.toString(2).padStart(8, "0")).join("");
  if (data.slice(0, 4) !== "0100") throw new Error("Expected byte mode");
  const countBits = version < 10 ? 8 : 16;
  const count = parseInt(data.slice(4, 4 + countBits), 2);
  const bytes = Array.from({ length: count }, (_, i) => parseInt(data.slice(4 + countBits + i * 8, 12 + countBits + i * 8), 2));
  return Buffer.from(bytes).toString("utf8");
}
