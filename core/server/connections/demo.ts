/**
 * The demo adapter (docs/spec-connections.md, "Adapters"): both categories,
 * from fixed sample data, with no network. The demo community and the tests
 * use it, so no real credentials are ever needed to show or test the feature.
 *
 * None of it is personal data: the people are the demo community's invented
 * residents (their emails at harborviewlofts.demo, hoaconnect.info demo
 * personas or example.com), and the entry photos and camera snapshots are PNGs drawn here
 * (a coloured frame per door or camera), never photographs.
 *
 * Door events are a fixed pattern laid back from `now` (passed in, so tests
 * pin it): the same seed always gives the same events at the same offsets, so
 * the demo always looks recent and the tests are stable.
 *
 * The sync methods (Decided 2) are implemented in memory, per adapter
 * instance, so their shapes are exercised before any real provider has them.
 */
import { deflateSync } from "node:zlib";
import type {
  AccessControlAdapter,
  AccessDoor,
  AccessEvent,
  AccessPerson,
  AccessResult,
  AccessSync,
  Camera,
  CameraAdapter,
  ConnectionImage,
  ListEventsInput,
  ListEventsResult,
} from "#core/shared/connections/categories";

export interface DemoOptions {
  /** The clock events are laid back from. Defaults to the real one. */
  readonly now?: () => Date;
}

// ── Fixed sample data ───────────────────────────────────────────────────────

export const DEMO_DOORS: readonly AccessDoor[] = Object.freeze([
  { id: "door-front", name: "Front entrance" },
  { id: "door-garage", name: "Garage gate" },
  { id: "door-lobby", name: "Lobby inner door" },
  { id: "door-roof", name: "Roof deck" },
]);

export const DEMO_PEOPLE: readonly AccessPerson[] = Object.freeze([
  // The demo community's own residents (core/shared/demo/seed.ts DEMO_UNITS and
  // scenario.ts PERSONAS), so People links each to a Harborview unit and
  // member. Three are there to be flagged: Marcus in the wrong unit, Riley
  // who moved out but can still open doors, and a unit HOA Connect lacks.
  { id: "p-01", name: "Ava Bennett", email: "ava.bennett@harborviewlofts.demo", unit: "101", active: true },
  { id: "p-02", name: "Daniel Okafor", email: "daniel.okafor@harborviewlofts.demo", unit: "101", active: true },
  { id: "p-03", name: "Priya Nair", email: "priya.nair@harborviewlofts.demo", unit: "201", active: true },
  { id: "p-04", name: "Marcus Reyes", email: "marcus.reyes@harborviewlofts.demo", unit: "103", active: true },
  { id: "p-05", name: "Sofia Marchetti", email: "sofia.marchetti@harborviewlofts.demo", unit: "202", active: true },
  { id: "p-06", name: "Owen Owner", email: "demo-owner@hoaconnect.info", unit: "104", active: true },
  { id: "p-07", name: "Tessa Tenant", email: "demo-tenant@hoaconnect.info", unit: "204", active: true },
  { id: "p-08", name: "Bea Board", email: "demo-board@hoaconnect.info", unit: "103", active: true },
  { id: "p-09", name: "Riley Moved", email: "riley.moved@example.com", unit: "302", active: true },
  { id: "p-10", name: "Terry Team", email: "demo-team@hoaconnect.info", unit: "203", active: false },
  { id: "p-11", name: "Cleaning crew", email: null, unit: null, active: true },
  { id: "p-12", name: "Guest suite", email: null, unit: "PH1", active: true },
]);

export const DEMO_CAMERAS: readonly Camera[] = Object.freeze([
  { id: "cam-front", name: "Front entrance", online: true },
  { id: "cam-garage", name: "Garage", online: true },
  { id: "cam-mail", name: "Mail room", online: true },
  { id: "cam-roof", name: "Roof deck", online: false },
]);

/** How many events the feed holds, and over how long. */
export const DEMO_EVENT_COUNT = 60;
const DEMO_EVENT_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
export const DEMO_DEFAULT_PER_PAGE = 25;
export const DEMO_MAX_PER_PAGE = 100;
const METHODS = ["face", "mobile", "pin", "card"] as const;

/** A small fixed-seed generator (mulberry32), so the pattern never changes. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface EventPattern {
  readonly id: string;
  readonly agoMs: number;
  readonly doorIndex: number;
  /** Index into DEMO_PEOPLE, or -1 for an unknown face / code. */
  readonly personIndex: number;
  readonly method: string;
  readonly result: AccessResult;
  readonly hasPhoto: boolean;
}

/** The fixed pattern, newest first. */
const PATTERN: readonly EventPattern[] = (() => {
  const rand = seeded(1033);
  const offsets = Array.from({ length: DEMO_EVENT_COUNT }, () => Math.floor(rand() * DEMO_EVENT_SPAN_MS)).sort((a, b) => a - b);
  return offsets.map((agoMs, i) => {
    const unknown = rand() < 0.08;
    const denied = unknown || rand() < 0.06;
    const method = METHODS[Math.floor(rand() * METHODS.length)]!;
    return {
      id: `evt-${String(i + 1).padStart(3, "0")}`,
      // At least a minute ago, so the newest is never "in the future" of `now`.
      agoMs: agoMs + 60_000,
      doorIndex: Math.floor(rand() * DEMO_DOORS.length),
      personIndex: unknown ? -1 : Math.floor(rand() * DEMO_PEOPLE.length),
      method,
      result: denied ? "denied" : "granted",
      // Face entries carry a photo; so does every denial.
      hasPhoto: method === "face" || denied,
    } satisfies EventPattern;
  });
})();

function eventAt(p: EventPattern, now: number): AccessEvent {
  const person = p.personIndex >= 0 ? DEMO_PEOPLE[p.personIndex]! : null;
  return {
    id: p.id,
    at: new Date(now - p.agoMs).toISOString(),
    door: DEMO_DOORS[p.doorIndex]!.name,
    doorId: DEMO_DOORS[p.doorIndex]!.id,
    person: person ? { id: person.id, name: person.name } : null,
    method: p.method,
    result: p.result,
    hasPhoto: p.hasPhoto,
  };
}

function offsetOf(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  const n = Number(cursor);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

function perPageOf(perPage: number | undefined): number {
  if (!perPage || !Number.isFinite(perPage)) return DEMO_DEFAULT_PER_PAGE;
  return Math.min(DEMO_MAX_PER_PAGE, Math.max(1, Math.floor(perPage)));
}

// ── Sample images (PNG, drawn here) ─────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export const DEMO_IMAGE_WIDTH = 320;
export const DEMO_IMAGE_HEIGHT = 180;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A hue from a string, so each door and camera has its own colour. */
function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function rgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/**
 * A 320×180 RGB PNG: a vertical gradient in the subject's hue, a darker frame
 * (a doorway or the camera's field), and a lighter band where a figure would
 * stand when `figure` is set. Abstract on purpose: no one is pictured.
 */
export function demoImagePng(key: string, figure: boolean): Buffer {
  const w = DEMO_IMAGE_WIDTH;
  const h = DEMO_IMAGE_HEIGHT;
  const hue = hueOf(key);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const frame = { x0: Math.round(w * 0.3), x1: Math.round(w * 0.7), y0: Math.round(h * 0.15) };
  const fig = { x0: Math.round(w * 0.44), x1: Math.round(w * 0.56), y0: Math.round(h * 0.4) };
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      let l = 0.25 + 0.35 * (y / h);
      const inFrame = x >= frame.x0 && x < frame.x1 && y >= frame.y0;
      const onEdge = inFrame && (x < frame.x0 + 4 || x >= frame.x1 - 4 || y < frame.y0 + 4);
      if (inFrame) l = 0.18;
      if (onEdge) l = 0.75;
      if (figure && x >= fig.x0 && x < fig.x1 && y >= fig.y0) l = 0.55;
      const [r, g, b] = rgb(hue, 0.45, l);
      const i = row + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const imageCache = new Map<string, Uint8Array>();

function image(key: string, figure: boolean): ConnectionImage {
  const k = `${key}:${figure}`;
  let bytes = imageCache.get(k);
  if (!bytes) {
    bytes = new Uint8Array(demoImagePng(key, figure));
    imageCache.set(k, bytes);
  }
  return { bytes, contentType: "image/png" };
}

// ── Adapters ────────────────────────────────────────────────────────────────

function demoSync(people: AccessPerson[]): AccessSync {
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const find = (id: string) => {
    const i = people.findIndex((p) => p.id === id);
    if (i < 0) throw new Error("No such person in the demo");
    return i;
  };
  return {
    async findPerson({ email, name }) {
      const e = norm(email);
      const n = norm(name);
      return (e && people.find((p) => norm(p.email) === e)) || (n && people.find((p) => norm(p.name) === n)) || null;
    },
    async suspendPerson(id) {
      const i = find(id);
      people[i] = { ...people[i]!, active: false };
    },
    async restorePerson(id) {
      const i = find(id);
      people[i] = { ...people[i]!, active: true };
    },
  };
}

export function demoAccessAdapter(options: DemoOptions = {}): AccessControlAdapter {
  const clock = options.now ?? (() => new Date());
  // Per instance, so sync changes stay with the adapter that made them.
  const people: AccessPerson[] = DEMO_PEOPLE.map((p) => ({ ...p }));
  return {
    provider: "demo",
    category: "access_control",
    async test() {
      return { ok: true };
    },
    async listEvents(input: ListEventsInput = {}): Promise<ListEventsResult> {
      const now = clock().getTime();
      const since = input.since ? Date.parse(input.since) : Number.NaN;
      const all = PATTERN.map((p) => eventAt(p, now)).filter(
        (e) =>
          (Number.isNaN(since) || Date.parse(e.at) >= since) &&
          (!input.door || e.doorId === input.door) &&
          (!input.result || e.result === input.result)
      );
      const from = offsetOf(input.cursor);
      const per = perPageOf(input.perPage);
      const events = all.slice(from, from + per);
      return { events, next: from + per < all.length ? String(from + per) : null };
    },
    async eventPhoto(id: string) {
      const p = PATTERN.find((e) => e.id === id);
      if (!p || !p.hasPhoto) return null;
      return image(DEMO_DOORS[p.doorIndex]!.id, true);
    },
    async listPeople(input: { cursor?: string | null } = {}) {
      const from = offsetOf(input.cursor);
      const per = DEMO_DEFAULT_PER_PAGE;
      return { items: people.slice(from, from + per).map((p) => ({ ...p })), next: from + per < people.length ? String(from + per) : null };
    },
    async listDoors() {
      return DEMO_DOORS.map((d) => ({ ...d }));
    },
    async personUnits() {
      return Object.fromEntries(people.filter((p) => p.unit).map((p) => [p.id, p.unit!]));
    },
    sync: demoSync(people),
  };
}

export function demoCameraAdapter(): CameraAdapter {
  return {
    provider: "demo",
    category: "cameras",
    async test() {
      return { ok: true };
    },
    async listCameras() {
      return DEMO_CAMERAS.map((c) => ({ ...c }));
    },
    async snapshot(id: string) {
      const cam = DEMO_CAMERAS.find((c) => c.id === id);
      if (!cam || !cam.online) return null;
      return image(cam.id, false);
    },
    // The demo has no vendor player: Live is not offered for it.
    async liveUrl(_id: string) {
      return null;
    },
  };
}
