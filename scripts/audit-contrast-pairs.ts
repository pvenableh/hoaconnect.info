#!/usr/bin/env npx tsx
/**
 * Contrast-pairs audit — every foreground/background token pair in
 * `theme-app.css`, graded against WCAG AA, in light AND dark.
 *
 * `tests/shared/glass-accent-tokens.test.ts` guards the accent-token
 * declaration trap; nothing graded the COLOURS. The theme file's own comments
 * record the cost of that: `--destructive` measured 1.70:1 on the dark card and
 * `--success` 4.41:1 on a white one, both found by someone squinting.
 *
 * A GATE: 4.5:1 for text pairs, 3:1 for the UI-fill pairs (a button label is
 * text, so it is held to 4.5; a status colour used only as a border/icon is 3).
 *
 * Resolution is in `scripts/lib/contrast.ts` (hex / rgb / hsl / `var()` /
 * `light-dark()`). A pair that cannot be resolved is a FINDING, not a pass —
 * otherwise a refactor to `color-mix()` would turn the gate vacuously green.
 *
 * Usage:
 *   pnpm audit:contrast-pairs           # report every pair
 *   pnpm audit:contrast-pairs --check   # gate
 */
import {
  blockBodies,
  contrastRatio,
  gradePair,
  parseColor,
  parseDeclarations,
  resolveValue,
  type Mode,
  type PairSpec,
  type RGB,
} from "./lib/contrast";
import { finish, flags, readRepoFile, type Finding } from "./lib/audit-kit";
import { TINT_SWATCH_IDS } from "../core/shared/branding/accent";

/**
 * 2026-11-05 — measured **1**: `--theme-button-text` (#fff) on
 * `--theme-button-hover-bg` (#008fbb) is 3.72:1 in light mode. It is the hover
 * state of the primary button, and `--theme-accent-hover` (#008fbb) is the same
 * value. Recorded, not fixed (Phase 8 records findings). Fix = darken the light
 * half of `--theme-button-hover-bg` to roughly #007aa3 or below, then set this
 * to 0 — the target is a GATE AT 0.
 *
 * 2026-11-05 (Phase 9) — **0**: light `--theme-button-hover-bg` #008fbb → #00668a (white on it 6.43:1; hover now darkens in light mode). A gate at 0 from here.
 */
const BASELINE = 0;

const THEME = "core/app/assets/css/theme-app.css";

/** The fixed tint swatches (core/shared/branding/accent.ts, minus the community's). */
const TINT_SWATCHES = TINT_SWATCH_IDS.filter((id) => id !== "community");

/** Body text on the two grounds a page can sit on. */
const TEXT_ON = ["--theme-bg-primary", "--theme-card-bg", "--theme-bg-elevated"];

const PAIRS: PairSpec[] = [
  // The shadcn bridge: every `--x` against its `--x-foreground`.
  { fg: "--primary-foreground", bg: "--primary", min: 4.5 },
  { fg: "--destructive-foreground", bg: "--destructive", min: 4.5 },
  { fg: "--success-foreground", bg: "--success", min: 4.5 },
  { fg: "--warning-foreground", bg: "--warning", min: 4.5 },
  { fg: "--info-foreground", bg: "--info", min: 4.5 },
  { fg: "--theme-button-text", bg: "--theme-button-bg", min: 4.5 },
  { fg: "--theme-button-text", bg: "--theme-button-hover-bg", min: 4.5 },
  // Text ramp — `t-text-*` — on every ground.
  ...TEXT_ON.flatMap((bg) =>
    ["--theme-text-primary", "--theme-text-secondary", "--theme-text-tertiary", "--theme-text-muted"].map(
      (fg): PairSpec => ({ fg, bg, min: 4.5 }),
    ),
  ),
  // Links and accent text.
  ...TEXT_ON.flatMap((bg) =>
    ["--theme-link-color", "--theme-accent-primary"].map((fg): PairSpec => ({ fg, bg, min: 4.5 })),
  ),
  // Status colours are used as TEXT far more than as fills (`text-destructive`).
  ...TEXT_ON.flatMap((bg) =>
    ["--destructive", "--success", "--warning", "--info"].map((fg): PairSpec => ({ fg, bg, min: 4.5 })),
  ),
  // The tint swatches (Phase 4): each swatch's ink as text on every ground and
  // as a button fill (and its hover) under the button label, and the text ramp
  // on its tinted glass. Clear glass is the card ground, graded above.
  ...TINT_SWATCHES.flatMap((sw): PairSpec[] => [
    ...TEXT_ON.map((bg): PairSpec => ({ fg: `--tint-${sw}-ink`, bg, min: 4.5 })),
    { fg: "--theme-button-text", bg: `--tint-${sw}-ink`, min: 4.5 },
    { fg: "--theme-button-text", bg: `--tint-${sw}-ink-hover`, min: 4.5 },
    { fg: "--theme-text-primary", bg: `--tint-${sw}-glass`, min: 4.5 },
    { fg: "--theme-text-secondary", bg: `--tint-${sw}-glass`, min: 4.5 },
  ]),
  // The attention treatment for a solid card (Phase 4): its ground under the
  // text ramp, and the warning colour that says why, on it.
  { fg: "--theme-text-primary", bg: "--attention-bg", min: 4.5 },
  { fg: "--theme-text-secondary", bg: "--attention-bg", min: 4.5 },
  // `.card-attention` steps its muted text up to tertiary (earnest-ui.css):
  // dark muted is 4.63:1 on the card itself, so any warmth at all sinks it.
  { fg: "--theme-text-tertiary", bg: "--attention-bg", min: 4.5 },
  { fg: "--warning", bg: "--attention-bg", min: 4.5 },
];

const css = readRepoFile(THEME);
const bodies = blockBodies(css, "html.theme-app");
if (bodies.length === 0) {
  console.error(`✗ contrast-pairs audit: no \`html.theme-app { … }\` block found in ${THEME}.`);
  process.exit(1);
}
const decls = new Map<string, string>();
for (const b of bodies) for (const [k, v] of parseDeclarations(b)) decls.set(k, v);

const findings: Finding[] = [];
const all: string[] = [];
for (const mode of ["light", "dark"] as Mode[]) {
  for (const spec of PAIRS) {
    const r = gradePair(spec, decls, mode);
    const line = r.ratio != null ? `${r.ratio.toFixed(2)}:1` : (r.reason ?? "unresolved");
    all.push(`${r.ok ? "ok  " : "FAIL"} ${mode.padEnd(5)} ${spec.fg} on ${spec.bg}  ${line} (min ${spec.min})`);
    if (!r.ok) {
      findings.push({ file: THEME, line: 0, text: `${mode}: ${spec.fg} on ${spec.bg} — ${line} (needs ${spec.min})` });
    }
  }
}

// ── Liquid Glass (earnest-ui.css, `.lg`): the pane is the elevated ground at the
// thickness's fill over whatever is behind, which can be pure black or pure
// white (no credit for the blur). Graded with and without the strongest tint
// (a swatch ink washed over the pane at GLASS_TINT_MAX). Roles it may carry:
// clear glass, glyphs (3:1); regular, primary text; thick, primary and
// secondary. The quieter roles resolve upward inside glass (earnest-ui.css),
// so they are not graded as themselves.
const UI_CSS = "core/app/assets/css/earnest-ui.css";
// The ceiling P2 must keep: --glass-tint washes a pane at most this much (dark
// glass over white fails text at 12% with teal).
const GLASS_TINT_MAX = 0.08;
const mix = (top: RGB, bottom: RGB, a: number): RGB =>
  [0, 1, 2].map((i) => Math.round(top[i]! * a + bottom[i]! * (1 - a))) as RGB;
const uiCss = readRepoFile(UI_CSS);
const uiDecls = new Map<string, string>();
for (const sel of [":root", ".dark"]) {
  const body = blockBodies(uiCss, sel).find((b) => b.includes("--lg-fill-thick") || b.includes("--lg-fill-clear"));
  if (!body) {
    console.error(`✗ contrast-pairs audit: no \`${sel}\` block with the --lg-fill tokens in ${UI_CSS}.`);
    process.exit(1);
  }
  for (const [k, v] of parseDeclarations(body)) uiDecls.set(`${sel}${k}`, v);
}
const GLASS: { name: string; fill: string; roles: { token: string; min: number }[] }[] = [
  { name: "clear", fill: "--lg-fill-clear", roles: [{ token: "--theme-text-primary", min: 3 }] },
  { name: "regular", fill: "--lg-fill-regular", roles: [{ token: "--theme-text-primary", min: 4.5 }] },
  {
    name: "thick",
    fill: "--lg-fill-thick",
    roles: [
      { token: "--theme-text-primary", min: 4.5 },
      { token: "--theme-text-secondary", min: 4.5 },
    ],
  },
];
const glassRows: string[] = [];
let glassCount = 0;
for (const mode of ["light", "dark"] as Mode[]) {
  const sel = mode === "dark" ? ".dark" : ":root";
  const fillOf = (token: string, m: Mode) => {
    const raw = uiDecls.get(`${m === "dark" ? ".dark" : ":root"}${token}`) ?? uiDecls.get(`:root${token}`);
    return raw ? parseFloat(raw) / 100 : NaN;
  };
  const resolve = (token: string, m: Mode = mode) => {
    const v = decls.get(token);
    const r = v == null ? null : resolveValue(v, decls, m);
    return r ? parseColor(r) : null;
  };
  void sel;
  for (const g of GLASS) {
    for (const behind of [[0, 0, 0], [255, 255, 255]] as RGB[]) {
      // Clear glass carries glyphs only and is only worn with the adaptive
      // classes: over a dark photo `.lg--over-dark` (the dark material), over a
      // light one `.lg--over-light`. So it is graded in the material the photo
      // calls for, once, not in the page's mode.
      if (g.name === "clear" && mode === "dark") continue;
      const eff: Mode = g.name === "clear" ? (behind[0] ? "light" : "dark") : mode;
      const ground = resolve("--theme-bg-elevated", eff);
      const fill = fillOf(g.fill, eff);
      for (const swatch of [null, ...TINT_SWATCHES]) {
        const ink = swatch ? resolve(`--tint-${swatch}-ink`, eff) : null;
        for (const role of g.roles) {
          glassCount += 1;
          const fg = resolve(role.token, eff);
          const label = `${g.name === "clear" ? "either" : mode}: glass ${g.name} over ${behind[0] ? "white" : "black"}${swatch ? ` + ${swatch} tint` : ""}, ${role.token}`;
          if (!ground || !fg || Number.isNaN(fill) || (swatch && !ink)) {
            findings.push({ file: UI_CSS, line: 0, text: `${label} — unresolved` });
            continue;
          }
          let pane = mix(ground, behind, fill);
          if (ink) pane = mix(ink, pane, GLASS_TINT_MAX);
          const ratio = contrastRatio(fg, pane);
          const ok = ratio >= role.min;
          glassRows.push(`${ok ? "ok  " : "FAIL"} ${label}  ${ratio.toFixed(2)}:1 (min ${role.min})`);
          if (!ok) findings.push({ file: UI_CSS, line: 0, text: `${label} — ${ratio.toFixed(2)}:1 (needs ${role.min})` });
        }
      }
    }
  }
}

if (flags.list) for (const l of glassRows) console.log(`  ${l}`);
if (flags.list) for (const l of all) console.log(`  ${l}`);

finish({
  name: "contrast-pairs",
  script: "audit-contrast-pairs.ts",
  baseline: BASELINE,
  findings,
  note: `${PAIRS.length * 2} pair×mode combinations graded, and ${glassCount} glass pairs.`,
  fix: [
    "A token pair dropped under WCAG AA. Move the token in theme-app.css (both the",
    "`light-dark()` pair and the `@supports` fallback block further down), not the pair list.",
  ],
});
