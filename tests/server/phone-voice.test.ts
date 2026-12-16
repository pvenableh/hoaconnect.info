/**
 * The custom voice (docs/spec-phone-line.md §13, §16 PH.6v): rendering, `speak`,
 * the routes and the audio address. ElevenLabs and Directus are stubs; nothing
 * leaves the process.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { LINE, ORG, config, db, seedOrg, stubPhoneGlobals, fakeBatch } from "./__fixtures__/phone-db";

type Row = Record<string, any>;

/** Files the fake Directus holds, by id. */
const files = new Map<string, { description: string; bytes: Buffer; folder: string; uploaded?: string }>();
const log: string[] = [];
let fileSeq = 0;
let failUpload = false;

const sdk = {
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
  uploadFiles: (form: FormData) => ({ op: "uploadFiles", form }),
  deleteFiles: (ids: string[]) => ({ op: "deleteFiles", ids }),
  readFiles: (query: any) => ({ op: "readFiles", query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  readFile: (id: string) => ({ op: "readFile", id }),
  readAssetArrayBuffer: (id: string) => ({ op: "asset", id }),
};
vi.mock("@directus/sdk", () => sdk);
vi.mock("#core/server/utils/directus-graphql", () => ({ readItemsBatch: (specs: any) => fakeBatch(specs) }));
vi.mock("#core/server/utils/phone-state", () => ({
  phoneOrgId: async (b: any) => String(b?.orgId ?? ""),
  phoneError: (statusCode: number, statusMessage: string, reason?: string) => Object.assign(new Error(statusMessage), { statusCode, statusMessage, data: reason ? { reason } : undefined }),
  loadPhoneState: async () => ({ state: true }),
}));

const directus = {
  request: async (o: any) => {
    if (o.op === "updateItem") {
      const row = db.rows(o.collection).find((r) => r.id === o.id)!;
      Object.assign(row, o.data);
      log.push("write-audio");
      return row;
    }
    if (o.op === "uploadFiles") {
      if (failUpload) throw new Error("directus refused");
      const id = `file-${++fileSeq}`;
      const file = o.form.get("file") as File;
      files.set(id, { description: String(o.form.get("description")), bytes: Buffer.from(await file.arrayBuffer()), folder: String(o.form.get("folder")) });
      log.push(`upload:${id}`);
      return { id };
    }
    if (o.op === "deleteFiles") {
      for (const id of o.ids) files.delete(id);
      log.push(`delete:${o.ids.join(",")}`);
      return null;
    }
    // Filters are not applied: the code must check the mark and the date itself.
    if (o.op === "readFiles") return [...files].map(([id, f]) => ({ id, description: f.description, uploaded_on: f.uploaded ?? null }));
    if (o.op === "readItems") return db.rows(o.collection).map((r) => ({ ...r }));
    if (o.op === "readFile") {
      const f = files.get(o.id);
      if (!f) throw new Error("no file");
      return { id: o.id, description: f.description };
    }
    if (o.op === "asset") {
      const f = files.get(o.id);
      if (!f) throw new Error("no file");
      return f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.length);
    }
    throw new Error(`unexpected ${o.op}`);
  },
};

/** ElevenLabs: records what it was asked, answers 200 unless told otherwise. */
const eleven = { calls: [] as Array<{ url: string; init: any; text: string }>, status: [] as number[], failTextContaining: null as string | null, inFlight: 0, peak: 0 };
function stubFetch() {
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    const text = JSON.parse(init.body).text as string;
    eleven.calls.push({ url, init, text });
    eleven.inFlight++;
    eleven.peak = Math.max(eleven.peak, eleven.inFlight);
    await new Promise((r) => setTimeout(r, 1));
    eleven.inFlight--;
    const queued = text === "Thank you for calling Elm Court." ? eleven.status.shift() : undefined;
    const status = queued ?? (eleven.failTextContaining && text.includes(eleven.failTextContaining) ? 500 : 200);
    return { ok: status >= 200 && status < 300, status, arrayBuffer: async () => new TextEncoder().encode(`mp3:${text}`).buffer };
  });
}

const voice = await import("#core/server/utils/phone-voice");
const media = await import("#core/server/utils/phone-media");
const { AUDIO_MODEL } = await import("#core/shared/phone/voices");
const { RECORD_FILE_MARKS, RECORD_FOLDER_KEYS } = await import("#core/shared/records/files");

const lineRow = () => db.rows("phone_lines")[0]!;
const audioOf = () => lineRow().audio as { model: string; items: Record<string, any>; failed: string[] };

function seedLine(over: Row = {}, orgOver: Row = {}) {
  seedOrg({ active_addons: { phone_line: true, phone_voice: true }, ...orgOver });
  db.rows("phone_lines").push({ id: LINE, organization: ORG, state: "active", voice: "us-woman", audio: null, greeting_text: null, after_hours_text: null, ...over });
  db.rows("phone_directory_entries").push({ id: "e1", line: LINE, menu_key: 1, label: "the board", active: true, date_created: "2026-01-01" });
}

beforeEach(() => {
  stubPhoneGlobals();
  Object.assign(config, { elevenlabsApiKey: "test-key", directus: { staticToken: "static-token-for-tests" } });
  vi.stubGlobal("getTypedDirectus", () => directus);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { [RECORD_FOLDER_KEYS.phonePrompt]: "folder-phone" } }));
  files.clear();
  log.length = 0;
  fileSeq = 0;
  failUpload = false;
  Object.assign(eleven, { calls: [], status: [], failTextContaining: null, inFlight: 0, peak: 0 });
  voice.voiceTiming.retryStep = 1;
  voice.forgetPreviews();
  stubFetch();
});

const FIXED = 8; // §5's fixed lines
const ALL = FIXED + 3; // greeting, after_hours, one entry

describe("renderLineVoice", () => {
  it("renders every prompt on a save, in the voice's id, with the spec's request", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(ALL);
    const first = eleven.calls[0]!;
    expect(first.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/1hjxX3gl4RxJXOrfvtwc?output_format=mp3_44100_128");
    expect(first.init.headers["xi-api-key"]).toBe("test-key");
    expect(JSON.parse(first.init.body)).toMatchObject({ model_id: "eleven_multilingual_v2", voice_settings: { stability: 0.65, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 0.9 } });
    expect(eleven.peak).toBeLessThanOrEqual(2);
    expect(audioOf().model).toBe(AUDIO_MODEL);
    expect(Object.keys(audioOf().items)).toHaveLength(ALL);
    expect(audioOf().items.greeting).toMatchObject({ voice: "us-woman", text: "Thank you for calling Elm Court." });
    expect(audioOf().failed).toEqual([]);
    expect(log.filter((l) => l === "write-audio")).toHaveLength(1);
    for (const f of files.values()) expect(f).toMatchObject({ description: RECORD_FILE_MARKS.phonePrompt, folder: "folder-phone" });
  });

  it("renders nothing for unchanged text, and nothing at all when the add-on is off or the voice is standard", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    eleven.calls.length = 0;
    log.length = 0;
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(0);
    expect(log).toEqual([]);

    lineRow().voice = "standard";
    await voice.renderLineVoice(ORG);
    lineRow().voice = "us-woman";
    db.rows("hoa_organizations")[0]!.active_addons = { phone_line: true };
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(0);
    expect(files.size).toBe(ALL); // choice and audio are kept
  });

  it("renders one prompt for one changed label and leaves the old file for the sweep", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    const before = audioOf().items["entry:e1"].file;
    eleven.calls.length = 0;
    db.rows("phone_directory_entries")[0]!.label = "the office";
    await voice.renderLineVoice(ORG);
    expect(eleven.calls.map((c) => c.text)).toEqual(["For the office, press 1."]);
    expect(files.has(before)).toBe(true);
    expect(files.size).toBe(ALL + 1);
    expect(audioOf().items["entry:e1"].file).not.toBe(before);
  });

  it("renders everything for a new voice and points at none of the old files", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    const old = [...files.keys()];
    eleven.calls.length = 0;
    lineRow().voice = "gb-man";
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(ALL);
    expect(eleven.calls[0]!.url).toContain("YiiXyWkBRocVZ3HPQKXo");
    const used = Object.values(audioOf().items).map((i: any) => i.file);
    for (const id of old) expect(used).not.toContain(id);
    // and back again renders again
    eleven.calls.length = 0;
    lineRow().voice = "us-woman";
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(ALL);
  });

  it("re-renders everything when the stored model is not the current one", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    audioOf().model = "eleven_multilingual_v2/mp3_44100_128/v0";
    eleven.calls.length = 0;
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(ALL);
    expect(files.size).toBe(ALL * 2); // the old ones wait for the sweep
  });

  it("retries a 429, waiting longer each time, and gives up after four", async () => {
    seedLine();
    voice.voiceTiming.retryStep = 10;
    eleven.status = [429, 429, 200];
    const started = vi.spyOn(globalThis, "setTimeout");
    await voice.renderLineVoice(ORG);
    const waits = started.mock.calls.map((c) => c[1]).filter((ms) => typeof ms === "number" && ms >= 10 && ms <= 40);
    expect(waits).toEqual(expect.arrayContaining([10, 20]));
    expect(audioOf().failed).toEqual([]);
    started.mockRestore();

    db.rows("phone_lines").length = 0;
    db.rows("phone_directory_entries").length = 0;
    db.rows("hoa_organizations").length = 0;
    files.clear();
    seedLine();
    eleven.calls.length = 0;
    eleven.status = [429, 429, 429, 429, 429]; // the greeting: one try and four retries, all refused
    await voice.renderLineVoice(ORG);
    expect(audioOf().failed).toEqual(["greeting"]);
    expect(eleven.calls.filter((c) => c.text.startsWith("Thank you for calling Elm"))).toHaveLength(5);
  });

  it("lists a prompt that will not render in `failed`, keeps the rest, and speaks it", async () => {
    seedLine();
    eleven.failTextContaining = "press 1";
    await voice.renderLineVoice(ORG);
    expect(audioOf().failed).toEqual(["entry:e1"]);
    expect(audioOf().items["entry:e1"]).toBeUndefined();
    expect(Object.keys(audioOf().items)).toHaveLength(ALL - 1);
    const loaded = { line: lineRow() as any, addons: { phone_line: true, phone_voice: true } };
    expect(voice.speak(loaded, "entry:e1", "For the board, press 1.")).toEqual({ say: "For the board, press 1." });
    expect(voice.speak(loaded, "wrong_key", "That isn't one of the choices.")).toHaveProperty("play");
    // "Try again" renders only what failed
    eleven.failTextContaining = null;
    eleven.calls.length = 0;
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(1);
    expect(audioOf().failed).toEqual([]);
  });

  it("with no ElevenLabs key makes no request and lists everything as failed", async () => {
    seedLine();
    config.elevenlabsApiKey = "";
    await voice.renderLineVoice(ORG);
    expect(eleven.calls).toHaveLength(0);
    expect(audioOf().failed).toHaveLength(ALL);
    expect(files.size).toBe(0);
  });

  it("a store that fails leaves the prompt spoken and the save alone", async () => {
    seedLine();
    failUpload = true;
    await expect(voice.renderLineVoice(ORG)).resolves.toBeUndefined();
    expect(audioOf().failed).toHaveLength(ALL);
  });

  it("two renders at once lose no file", async () => {
    seedLine();
    const a = voice.renderLineVoice(ORG);
    const b = voice.renderLineVoice(ORG);
    await Promise.all([a, b]);
    expect(eleven.calls).toHaveLength(ALL); // the second found nothing to do
    expect(files.size).toBe(ALL);
    const pointed = Object.values(audioOf().items).map((i) => i.file).sort();
    expect([...files.keys()].sort()).toEqual(pointed);

    // two saves with different text, at once
    db.rows("phone_directory_entries")[0]!.label = "the office";
    const c = voice.renderLineVoice(ORG);
    lineRow().greeting_text = "Hello from Elm Court.";
    const d = voice.renderLineVoice(ORG);
    await Promise.all([c, d]);
    expect(audioOf().items.greeting.text).toBe("Hello from Elm Court.");
    expect(audioOf().items["entry:e1"].text).toBe("For the office, press 1.");
    for (const i of Object.values(audioOf().items)) expect(files.has(i.file)).toBe(true);
  });

  it("the sweep deletes only marked files that are a day old and that no line points to", async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    const used = [...files.keys()];
    const old = "2026-12-01T00:00:00.000Z";
    const now = new Date("2026-12-16T12:00:00.000Z");
    for (const f of files.values()) f.uploaded = old;
    const bytes = Buffer.from("x");
    files.set("orphan", { description: RECORD_FILE_MARKS.phonePrompt, bytes, folder: "f", uploaded: old });
    files.set("fresh", { description: RECORD_FILE_MARKS.phonePrompt, bytes, folder: "f", uploaded: "2026-12-16T11:00:00.000Z" });
    files.set("undated", { description: RECORD_FILE_MARKS.phonePrompt, bytes, folder: "f" });
    files.set("not-ours", { description: "", bytes, folder: "f", uploaded: old });
    expect(await media.cleanPromptFiles({ now, dry: true })).toBe(1);
    expect(files.has("orphan")).toBe(true);
    expect(await media.cleanPromptFiles({ now })).toBe(1);
    expect([...files.keys()].sort()).toEqual([...used, "fresh", "undated", "not-ours"].sort());

    // The lines cannot be read: nothing is deleted on a doubt.
    files.set("orphan", { description: RECORD_FILE_MARKS.phonePrompt, bytes, folder: "f", uploaded: old });
    const real = directus.request;
    directus.request = async (o: any) => {
      if (o.op === "readItems") throw new Error("down");
      return real(o);
    };
    await expect(media.cleanPromptFiles({ now })).rejects.toThrow("down");
    directus.request = real;
    expect(files.has("orphan")).toBe(true);
  });

  it("a failed write deletes what it just made and says so", async () => {
    seedLine();
    const real = directus.request;
    directus.request = async (o: any) => {
      if (o.op === "updateItem") throw new Error("write failed");
      return real(o);
    };
    await expect(voice.renderLineVoice(ORG)).rejects.toThrow("write failed");
    directus.request = real;
    expect(files.size).toBe(0);
  });
});

describe("speak", () => {
  const rendered = async () => {
    seedLine();
    await voice.renderLineVoice(ORG);
    return { line: lineRow() as any, addons: { phone_line: true, phone_voice: true } };
  };

  it("plays a signed address when everything matches", async () => {
    const loaded = await rendered();
    const out = voice.speak(loaded, "greeting", "Thank you for calling Elm Court.") as { play: string };
    const url = new URL(out.play);
    expect(url.origin + url.pathname).toBe(`https://app.example.test/api/phone/audio/${audioOf().items.greeting.file}`);
    expect(media.verifyAudio(audioOf().items.greeting.file, url.searchParams.get("e"), url.searchParams.get("s"))).toBe(true);
    // the same all day, so Twilio can cache it
    expect(media.phoneAudioUrl("f", Date.UTC(2026, 11, 16, 1))).toBe(media.phoneAudioUrl("f", Date.UTC(2026, 11, 16, 23)));
  });

  it("says when the add-on is off, the voice is standard, the text or the voice changed, or the model is old", async () => {
    const loaded = await rendered();
    const text = "Thank you for calling Elm Court.";
    expect(voice.speak({ ...loaded, addons: { phone_line: true, phone_voice: false } }, "greeting", text)).toEqual({ say: text });
    expect(voice.speak({ ...loaded, line: { ...loaded.line, voice: "standard" } }, "greeting", text)).toEqual({ say: text });
    expect(voice.speak(loaded, "greeting", `${text} `)).toEqual({ say: `${text} ` });
    expect(voice.speak({ ...loaded, line: { ...loaded.line, voice: "us-man" } }, "greeting", text)).toEqual({ say: text });
    expect(voice.speak({ ...loaded, line: { ...loaded.line, audio: { ...audioOf(), model: "old" } } }, "greeting", text)).toEqual({ say: text });
    expect(voice.speak({ ...loaded, line: { ...loaded.line, audio: null } }, "greeting", text)).toEqual({ say: text });
    expect(voice.speak(loaded, "no_such_prompt", "x")).toEqual({ say: "x" });
  });

  it("makes no network or Directus call, and says when APP_URL is unusable", async () => {
    const loaded = await rendered();
    eleven.calls.length = 0;
    log.length = 0;
    const spy = vi.spyOn(directus, "request");
    voice.speak(loaded, "greeting", "Thank you for calling Elm Court.");
    expect(eleven.calls).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
    config.public = { appUrl: "" };
    expect(voice.speak(loaded, "greeting", "Thank you for calling Elm Court.")).toEqual({ say: "Thank you for calling Elm Court." });
  });
});

describe("the audio route", () => {
  let handler: (e: H3Event) => Promise<any>;
  const headers: Record<string, string> = {};
  const call = async (fileId: string, query: Record<string, string>) => {
    for (const k of Object.keys(headers)) delete headers[k];
    vi.stubGlobal("getRouterParam", () => fileId);
    vi.stubGlobal("getQuery", () => query);
    vi.stubGlobal("setHeader", (_e: unknown, k: string, v: string) => void (headers[k] = v));
    return handler({} as H3Event);
  };
  const signed = (id: string, e = media.audioExpiry()) => ({ e: String(e), s: media.signAudio(id, e) });
  let id: string;

  beforeEach(async () => {
    vi.stubGlobal("defineEventHandler", (f: any) => f);
    vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage), e));
    handler = (await import("../../core/server/api/phone/audio/[fileId].get")).default as any;
    seedLine();
    await voice.renderLineVoice(ORG);
    id = audioOf().items.greeting.file;
  });

  it("serves a marked file with a good signature", async () => {
    const out = await call(id, signed(id));
    expect(out.toString()).toBe("mp3:Thank you for calling Elm Court.");
    expect(headers).toMatchObject({ "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=86400", ETag: `"${id}"` });
  });

  it("answers 404 to an unsigned address, another id, a changed expiry, an expired one and a bad signature", async () => {
    const other = audioOf().items.saved.file;
    const s = signed(id);
    for (const [fid, q] of [
      [id, {}],
      [id, { e: s.e }],
      [other, s], // a changed id
      [id, { e: String(Number(s.e) + 86400), s: s.s }], // a changed expiry
      [id, signed(id, Math.floor(Date.now() / 1000) - 5)], // expired
      [id, { e: s.e, s: s.s.slice(0, -2) + "AA" }],
      [id, { e: s.e, s: "x" }],
      [id, { e: "abc", s: s.s }],
    ] as const) {
      await expect(call(fid, q as any)).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("answers 404 for a file without the mark, even with a good signature, and for a missing file", async () => {
    files.set("plain", { description: "record-lease", bytes: Buffer.from("secret"), folder: "x" });
    await expect(call("plain", signed("plain"))).rejects.toMatchObject({ statusCode: 404 });
    await expect(call("ghost", signed("ghost"))).rejects.toMatchObject({ statusCode: 404 });
  });

  it("signs with a key from the app token: another token does not verify", async () => {
    const s = signed(id);
    config.directus = { staticToken: "another-token" };
    expect(media.verifyAudio(id, s.e, s.s)).toBe(false);
  });
});

describe("the routes", () => {
  let admin: boolean;
  let gate: Row;
  let preview: (e: H3Event) => Promise<any>;
  let render: (e: H3Event) => Promise<any>;
  const headers: Record<string, string> = {};
  const post = (h: any, body: Row) => {
    vi.stubGlobal("readBody", async () => body);
    return h({} as H3Event);
  };

  beforeEach(async () => {
    admin = true;
    gate = { phone_line: true, phone_voice: false };
    vi.stubGlobal("defineEventHandler", (f: any) => f);
    vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage), e));
    vi.stubGlobal("setHeader", (_e: unknown, k: string, v: string) => void (headers[k] = v));
    vi.stubGlobal("getRoleContextWith", async () => ({
      context: { hats: { admin }, active: true },
      allowed: true,
      rows: { line: db.rows("phone_lines").map((r) => ({ id: r.id, state: r.state })), org_gate: [{ id: ORG, active_addons: gate, modules: null, is_demo: false }] },
    }));
    preview = (await import("../../core/server/api/org/phone/voice-preview.post")).default as any;
    render = (await import("../../core/server/api/org/phone/voice-render.post")).default as any;
    seedLine({}, { active_addons: gate });
  });

  it("voice-render without phone_voice is 402 and renders nothing; with it, it renders and answers the state", async () => {
    await expect(post(render, { orgId: ORG })).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "phone_voice" } });
    expect(eleven.calls).toHaveLength(0);
    gate.phone_voice = true;
    db.rows("hoa_organizations")[0]!.active_addons = { ...gate };
    expect(await post(render, { orgId: ORG })).toEqual({ state: true });
    expect(eleven.calls).toHaveLength(ALL);
  });

  it("voice-render checks the role before the add-on: a non-admin gets 404, never 402", async () => {
    admin = false;
    await expect(post(render, { orgId: ORG })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("voice-render answers the state even when the render cannot run", async () => {
    gate.phone_voice = true;
    config.elevenlabsApiKey = "";
    expect(await post(render, { orgId: ORG })).toEqual({ state: true });
  });

  it("the preview works without phone_voice and never contains the community's text", async () => {
    lineRow().greeting_text = "Welcome to the Secret Garden";
    const out = await post(preview, { orgId: ORG, voice: "gb-woman" });
    expect(Buffer.from(out).toString()).toBe("mp3:Thank you for calling. To reach the board, press 1.");
    expect(eleven.calls).toHaveLength(1);
    expect(eleven.calls[0]!.url).toContain("YgCEAipIrFdGtJBUCtDo");
    expect(eleven.calls[0]!.text).not.toMatch(/Elm Court|Secret Garden/);
    expect(headers["Cache-Control"]).toBe("private, max-age=86400");
    await post(preview, { orgId: ORG, voice: "gb-woman" });
    expect(eleven.calls).toHaveLength(1); // kept in memory
  });

  it("the preview refuses standard and an unknown voice (400), a non-admin (404), no phone line (402), and no key (503)", async () => {
    await expect(post(preview, { orgId: ORG, voice: "standard" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "voice" } });
    await expect(post(preview, { orgId: ORG, voice: "nope" })).rejects.toMatchObject({ statusCode: 400 });
    config.elevenlabsApiKey = "";
    await expect(post(preview, { orgId: ORG, voice: "us-man" })).rejects.toMatchObject({ statusCode: 503 });
    config.elevenlabsApiKey = "test-key";
    gate.phone_line = false;
    await expect(post(preview, { orgId: ORG, voice: "us-man" })).rejects.toMatchObject({ statusCode: 402 });
    gate.phone_line = true;
    admin = false;
    await expect(post(preview, { orgId: ORG, voice: "us-man" })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("the stored files", () => {
  it("the phone prompt mark, folder and storage tree agree, and the files skip the storage limit", async () => {
    expect(RECORD_FILE_MARKS.phonePrompt).toBe("record-phone-prompt");
    expect(RECORD_FOLDER_KEYS.phonePrompt).toBe("records/phone");
    const { STORAGE_TREE } = await import("#core/server/utils/org-storage");
    const records = STORAGE_TREE.find((n) => n.key === "records");
    expect(records?.children?.find((c) => c.key === "records/phone")?.name).toBe("Phone line");
    const enforce = vi.fn();
    vi.stubGlobal("enforceStorageLimit", enforce);
    seedLine();
    await voice.renderLineVoice(ORG);
    expect(enforce).not.toHaveBeenCalled();
  });
});
