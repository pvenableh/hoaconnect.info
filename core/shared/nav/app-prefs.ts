/**
 * Per-user workspace preferences, stored on `directus_users.app_prefs` (JSON,
 * added by scripts/add-user-app-prefs-field.ts). Today: the tint (Phase 4,
 * plan §2.4, decisions 4 and 8) and whether the dock names its apps
 * (on by default since operate-first Session 6, D1; Session 18 had it off), and
 * whether the attention line is open (Session 18: "What needs you" on the
 * dashboard, open by default; "Worth a look" on the hub pages, shut by
 * default). Per person rather than per device: a board member who keeps it
 * shut on the laptop keeps it shut on the phone.
 *
 * Shape: `{ tint: { on, swatch }, adapt, dock: { names }, attention: { home, hubs }, shell: { rail, list }, assistant: { warmth, depth },
 *   home: { hinted, ambient, orgs: { [orgId]: { tiles, roles, at } } }, guides: { off } }`. Every key optional, and
 * a default is never stored: Tint off, adapt on, the community's swatch and names on are
 * what an absent key means, so a person who never changed them stores nothing
 * (`dock.names: false` is the only dock value ever written), and the
 * community's colour itself is never copied in (it is read from the community
 * each time).
 *
 * `timeZone` (IANA) is the person's own clock for dates and times (the
 * account page's Language and time zone sheet). Absent means "my community's
 * zone", so a person who never chose one follows their community as before;
 * a write of `null` clears it. The language is NOT here: it lives on
 * Directus's own `directus_users.language` (core/shared/user-locale.ts).
 *
 * Light, Dark and Auto are NOT here: they live on `directus_users.appearance`,
 * which useAppearance has always owned.
 *
 * The old `{ dock: { palette, position, labels, glass } }` keys are dropped on
 * read, and the next write leaves them out of the row (no community is live,
 * so nothing is carried over). The old `labels` was the pre-Phase 4 switch;
 * `names` is the new one, so an old row's `labels: true` does not turn names on.
 *
 * Resolution (client, useAppearance): the user's stored value → this device's
 * localStorage cache → the default. The account value wins once it arrives,
 * which is what makes a tint chosen on the laptop follow you to the phone.
 *
 * Pure: the server routes sanitize every read and write through here, so a
 * body can never carry anything but these keys into the user row.
 */

import {
  DEFAULT_TINT_ON,
  DEFAULT_TINT_SWATCH,
  isTintSwatchId,
  type TintSwatchId,
} from "#core/shared/branding/accent";

import { validTimeZone } from "#core/shared/email/recurrence";
import { isTileKey, TILE_CAP, type TileKey } from "#core/shared/home/tiles";
import { HOME_ROLE_ORDER, type HomeRole } from "#core/shared/home/roles";
import { HINT_IDS } from "#core/shared/guides/hints";
import { sanitizeAssistantPrefs, withoutDefaultManner, type AssistantPrefs } from "#core/shared/ai/manner";

export type { TintSwatchId };

export interface TintPrefs {
  on?: boolean;
  swatch?: TintSwatchId;
}

/** Adapt floating controls to the photo behind them (P4). On unless turned off. */
export const DEFAULT_ADAPT = true;

export interface DockPrefs {
  /** Show each app's name under its icon. On (absent) by default. */
  names?: boolean;
}

/** Is the attention line open: on the dashboard (`home`), on the hub pages (`hubs`). */
export interface AttentionPrefs {
  home?: boolean;
  hubs?: boolean;
  /** The "Common questions about this…" line. */
  prompts?: boolean;
}

/**
 * The retired desktop shell choices (calm shell P4b). Nothing reads or writes
 * them since the Earnest shell parity plan; they are still parsed so a stored
 * value stays valid and round-trips untouched.
 */
export interface ShellPrefs {
  /** Was: the rail and page list instead of the dock. */
  rail?: boolean;
  /** Was: the page list beside the rail is open. */
  list?: boolean;
}

export const DEFAULT_SHELL: Required<ShellPrefs> = { rail: false, list: true };

/** One community's home layout (docs/plan-home-hybrid.md (d)). */
export interface HomeLayoutPrefs {
  /** Ordered tile keys, known keys only, at most six. */
  tiles: TileKey[];
  /** The hats held when last saved (a new hat appends its first default). */
  roles: HomeRole[];
  /** ISO time of the save, for pruning. */
  at: string;
}

/** The home's ambient backdrop: which look, or none. "waves" is the default. */
export type HomeAmbientPref = "waves" | "orbs" | "off";
export const DEFAULT_HOME_AMBIENT: HomeAmbientPref = "waves";
export const isHomeAmbient = (v: unknown): v is HomeAmbientPref => v === "waves" || v === "orbs" || v === "off";

/** The home: the one-time swipe hint, the backdrop, and each community's tiles. */
export interface HomePrefs {
  hinted?: boolean;
  /** Follows the account; the device keeps a copy for the first paint (useHomeAmbient). */
  ambient?: HomeAmbientPref;
  orgs?: Record<string, HomeLayoutPrefs>;
}

/** At most this many communities' layouts are kept; the oldest goes first. */
export const HOME_ORGS_MAX = 50;

/** Dismissed hints (core/shared/guides). `reset` is only ever in a write. */
export interface GuidePrefs {
  off?: string[];
  reset?: boolean;
}

export const GUIDES_OFF_MAX = 100;

export interface AppPrefs {
  guides?: GuidePrefs;
  /** How the assistant talks (core/shared/ai/manner.ts): warmth and depth. */
  assistant?: AssistantPrefs;
  home?: HomePrefs;
  shell?: ShellPrefs;
  tint?: TintPrefs;
  /** Adapt to photos. Absent means on (DEFAULT_ADAPT). */
  adapt?: boolean;
  dock?: DockPrefs;
  attention?: AttentionPrefs;
  /** The person's time zone (IANA). Absent: the community's. `null` only in a write, to clear it. */
  timeZone?: string | null;
}

/** What needs you opens on the dashboard; Worth a look stays one line on the hubs. */
export const DEFAULT_ATTENTION_OPEN: Required<AttentionPrefs> = { home: true, hubs: false, prompts: false };

/** Names under the dock's icons: on unless a person turns them off (D1, operate-first Session 6). */
export const DEFAULT_DOCK_NAMES = true;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function sanitizeGuides(input: unknown): GuidePrefs {
  if (!isRecord(input)) return {};
  const out: GuidePrefs = {};
  if (Array.isArray(input.off)) {
    const off = [...new Set(input.off.filter((id): id is string => typeof id === "string" && HINT_IDS.includes(id)))];
    if (off.length) out.off = off.slice(0, GUIDES_OFF_MAX);
  }
  if (input.reset === true) out.reset = true;
  return out;
}

/** The sections that hold something, and nothing else. */
function compact(prefs: AppPrefs): AppPrefs {
  const out: AppPrefs = {};
  if (prefs.tint && Object.keys(prefs.tint).length) out.tint = prefs.tint;
  if (typeof prefs.adapt === "boolean") out.adapt = prefs.adapt;
  if (prefs.dock && Object.keys(prefs.dock).length) out.dock = prefs.dock;
  if (prefs.attention && Object.keys(prefs.attention).length) out.attention = prefs.attention;
  if (prefs.shell && Object.keys(prefs.shell).length) out.shell = prefs.shell;
  if (prefs.assistant && Object.keys(prefs.assistant).length) out.assistant = prefs.assistant;
  if (prefs.home) {
    const home: HomePrefs = {};
    if (prefs.home.hinted === true) home.hinted = true;
    if (prefs.home.ambient) home.ambient = prefs.home.ambient;
    if (prefs.home.orgs && Object.keys(prefs.home.orgs).length) home.orgs = prefs.home.orgs;
    if (Object.keys(home).length) out.home = home;
  }
  if (typeof prefs.timeZone === "string") out.timeZone = prefs.timeZone;
  if (prefs.guides && Object.keys(prefs.guides).length) out.guides = prefs.guides;
  return out;
}

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A stored layout entry: known tile keys once each (capped), known hats, a time. */
export function sanitizeHomeLayout(input: unknown): HomeLayoutPrefs | null {
  if (!isRecord(input) || !Array.isArray(input.tiles)) return null;
  const tiles: TileKey[] = [];
  for (const k of input.tiles) if (isTileKey(k) && !tiles.includes(k) && tiles.length < TILE_CAP) tiles.push(k);
  const roles = Array.isArray(input.roles) ? HOME_ROLE_ORDER.filter((r) => (input.roles as unknown[]).includes(r)) : [];
  const at = typeof input.at === "string" && Number.isFinite(Date.parse(input.at)) ? input.at : new Date(0).toISOString();
  return { tiles, roles, at };
}

function sanitizeHome(input: unknown): HomePrefs {
  if (!isRecord(input)) return {};
  const out: HomePrefs = {};
  if (input.hinted === true) out.hinted = true;
  if (isHomeAmbient(input.ambient)) out.ambient = input.ambient;
  if (isRecord(input.orgs)) {
    const orgs: Record<string, HomeLayoutPrefs> = {};
    for (const [id, v] of Object.entries(input.orgs)) {
      if (!ORG_ID.test(id)) continue;
      const entry = sanitizeHomeLayout(v);
      if (entry) orgs[id] = entry;
    }
    out.orgs = pruneHomeOrgs(orgs);
  }
  return out;
}

/** Keep the newest HOME_ORGS_MAX entries by `at`. */
export function pruneHomeOrgs(orgs: Record<string, HomeLayoutPrefs>, max = HOME_ORGS_MAX): Record<string, HomeLayoutPrefs> {
  const entries = Object.entries(orgs);
  if (entries.length <= max) return orgs;
  entries.sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at));
  return Object.fromEntries(entries.slice(0, max));
}

/**
 * Keep only known keys with valid values; anything else is dropped, silently.
 * A default may come through here (a write may choose it, to clear the key);
 * `mergeAppPrefs` is what drops it before anything is stored.
 */
export function sanitizeAppPrefs(input: unknown): AppPrefs {
  if (!isRecord(input)) return {};
  const tint: TintPrefs = {};
  if (isRecord(input.tint)) {
    const t = input.tint;
    if (typeof t.on === "boolean") tint.on = t.on;
    if (isTintSwatchId(t.swatch)) tint.swatch = t.swatch;
  }
  const adapt = typeof input.adapt === "boolean" ? input.adapt : undefined;
  const dock: DockPrefs = {};
  if (isRecord(input.dock) && typeof input.dock.names === "boolean") dock.names = input.dock.names;
  const attention: AttentionPrefs = {};
  if (isRecord(input.attention)) {
    if (typeof input.attention.home === "boolean") attention.home = input.attention.home;
    if (typeof input.attention.hubs === "boolean") attention.hubs = input.attention.hubs;
    if (typeof input.attention.prompts === "boolean") attention.prompts = input.attention.prompts;
  }
  const shell: ShellPrefs = {};
  if (isRecord(input.shell)) {
    if (typeof input.shell.rail === "boolean") shell.rail = input.shell.rail;
    if (typeof input.shell.list === "boolean") shell.list = input.shell.list;
  }
  const out = compact({ tint, adapt, dock, attention, shell, assistant: sanitizeAssistantPrefs(input.assistant), home: sanitizeHome(input.home), timeZone: validTimeZone(input.timeZone), guides: sanitizeGuides(input.guides) });
  // A write may clear the zone; `compact` drops a null, so it is put back here
  // for the merge to see (it never reaches the row: the merge compacts again).
  if (input.timeZone === null) out.timeZone = null;
  return out;
}

/** Drop what an absent key already means. */
function withoutDefaults(prefs: AppPrefs): AppPrefs {
  const tint: TintPrefs = { ...prefs.tint };
  if (tint.on === DEFAULT_TINT_ON) delete tint.on;
  if (tint.swatch === DEFAULT_TINT_SWATCH) delete tint.swatch;
  const dock: DockPrefs = { ...prefs.dock };
  if (dock.names === DEFAULT_DOCK_NAMES) delete dock.names;
  const attention: AttentionPrefs = { ...prefs.attention };
  if (attention.home === DEFAULT_ATTENTION_OPEN.home) delete attention.home;
  if (attention.hubs === DEFAULT_ATTENTION_OPEN.hubs) delete attention.hubs;
  if (attention.prompts === DEFAULT_ATTENTION_OPEN.prompts) delete attention.prompts;
  const shell: ShellPrefs = { ...prefs.shell };
  if (shell.rail === DEFAULT_SHELL.rail) delete shell.rail;
  if (shell.list === DEFAULT_SHELL.list) delete shell.list;
  // `home.ambient` is kept even at the default: a stored value is a choice made on
  // some device and wins everywhere; no value means none was made (useHomeAmbient).
  const adapt = prefs.adapt === DEFAULT_ADAPT ? undefined : prefs.adapt;
  return compact({ tint, adapt, dock, attention, shell, assistant: withoutDefaultManner({ ...prefs.assistant }), home: prefs.home, timeZone: prefs.timeZone, guides: prefs.guides?.off?.length ? { off: prefs.guides.off } : undefined });
}

/**
 * `patch` over `base`, key by key; both are sanitized first, and the result
 * carries no default (choosing the default again removes the key).
 */
export function mergeAppPrefs(base: unknown, patch: unknown): AppPrefs {
  const a = sanitizeAppPrefs(base);
  const b = sanitizeAppPrefs(patch);
  return withoutDefaults({
    tint: { ...a.tint, ...b.tint },
    adapt: b.adapt ?? a.adapt,
    dock: { ...a.dock, ...b.dock },
    attention: { ...a.attention, ...b.attention },
    shell: { ...a.shell, ...b.shell },
    assistant: { ...a.assistant, ...b.assistant },
    // Per community: a patch's entry replaces only that community's.
    home: {
      hinted: a.home?.hinted || b.home?.hinted,
      ambient: b.home?.ambient ?? a.home?.ambient,
      orgs: pruneHomeOrgs({ ...a.home?.orgs, ...b.home?.orgs }),
    },
    // Dismissing adds, never drops another; a reset starts over.
    guides: { off: sanitizeGuides({ off: [...(b.guides?.reset ? [] : (a.guides?.off ?? [])), ...(b.guides?.off ?? [])] }).off },
    // A patch's zone replaces the stored one; its null clears it.
    timeZone: b.timeZone !== undefined ? b.timeZone : a.timeZone,
  });
}
