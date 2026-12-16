/**
 * The custom voice (docs/spec-phone-line.md §13). `speak` is what a call asks
 * for each prompt: synchronous, no network, no Directus. `renderLineVoice` is
 * what makes the audio ahead of time, after a save, when `phone_voice` goes on
 * and from "Try again"; never during a call.
 */
import { updateItem } from "@directus/sdk";
import type { LoadedLine } from "#core/server/utils/phone-line";
import { deletePromptFiles, phoneAudioUrl, storePromptFile } from "#core/server/utils/phone-media";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { phoneAddonsOf } from "#core/shared/phone/addons";
import { resolveMenu } from "#core/shared/phone/menu";
import { promptTexts, type Speech } from "#core/shared/phone/twiml";
import type { PhoneEntryRow } from "#core/shared/phone/types";
import { AUDIO_MODEL, isCustomVoice, isVoiceKey, type VoiceKey } from "#core/shared/phone/voices";

/** The ElevenLabs ids, designed in the platform's account (§13.1). */
export const ELEVENLABS_VOICE_IDS: Record<Exclude<VoiceKey, "standard">, string> = {
  "us-woman": "1hjxX3gl4RxJXOrfvtwc",
  "us-man": "Fj051ymhfeOrWMCtoaKk",
  "gb-woman": "YgCEAipIrFdGtJBUCtDo",
  "gb-man": "YiiXyWkBRocVZ3HPQKXo",
};

const MODEL_ID = "eleven_multilingual_v2";
const OUTPUT_FORMAT = "mp3_44100_128";
const VOICE_SETTINGS = { stability: 0.65, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 0.9 };

export interface AudioItem {
  voice: string;
  text: string;
  file: string;
}
export interface PhoneAudio {
  model?: string;
  items?: Record<string, AudioItem>;
  failed?: string[];
}

// ---- What a call plays -------------------------------------------------------

/**
 * `{ play: url }` only when `phone_voice` is on, the voice is not `standard`,
 * and the stored item's voice, model and text all match exactly; otherwise
 * `{ say: text }`. Makes no network or Directus call.
 */
export function speak(loaded: Pick<LoadedLine, "line" | "addons">, key: string, text: string): Speech {
  try {
    const { line, addons } = loaded;
    if (!addons?.phone_voice || !isCustomVoice(line?.voice)) return { say: text };
    const audio = line.audio as PhoneAudio | null | undefined;
    if (!audio || audio.model !== AUDIO_MODEL) return { say: text };
    const item = audio.items?.[key];
    if (!item || typeof item.file !== "string" || !item.file || item.voice !== line.voice || item.text !== text) return { say: text };
    const url = phoneAudioUrl(item.file);
    return url ? { play: url } : { say: text };
  } catch {
    return { say: text };
  }
}

// ---- ElevenLabs ---------------------------------------------------------------

/** True when the platform's ElevenLabs key is set. */
export function voiceConfigured(): boolean {
  return Boolean(String(useRuntimeConfig().elevenlabsApiKey ?? "").trim());
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The wait before retry `n` (1 to 4) after a 429: 600 ms longer each time. Tests may shorten it. */
export const voiceTiming = { retryStep: 600 };

/** Render one text in one voice. A 429 is retried up to four times. Throws when it still fails. */
export async function renderSpeech(voice: Exclude<VoiceKey, "standard">, text: string): Promise<Buffer> {
  const key = String(useRuntimeConfig().elevenlabsApiKey ?? "").trim();
  if (!key) throw new Error("no ElevenLabs key");
  const send = () =>
    fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_IDS[voice]}?output_format=${OUTPUT_FORMAT}`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: MODEL_ID, voice_settings: VOICE_SETTINGS }),
    });
  let res = await send();
  for (let attempt = 1; res.status === 429 && attempt <= 4; attempt++) {
    await sleep(voiceTiming.retryStep * attempt);
    res = await send();
  }
  if (!res.ok) throw new Error(`ElevenLabs answered ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error("ElevenLabs sent no audio");
  return bytes;
}

// ---- Rendering ------------------------------------------------------------------

const chains = new Map<string, Promise<unknown>>();
const PASSES = 3;

/**
 * Bring the community's prompt audio up to date: render what changed since the
 * last render, write `audio` once, delete files nothing points to. Does
 * nothing unless `phone_voice` is on and the voice is not `standard`. One at a
 * time per community: a second call waits for the first, then finds little or
 * nothing to do. Throws only when Directus cannot be read or written; a
 * prompt that fails to render is listed in `audio.failed` and spoken instead.
 */
export function renderLineVoice(orgId: string): Promise<void> {
  const run = (chains.get(orgId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    for (let pass = 0; pass < PASSES; pass++) if (!(await renderOnce(orgId))) return;
  });
  chains.set(orgId, run);
  const clear = () => {
    if (chains.get(orgId) === run) chains.delete(orgId);
  };
  run.then(clear, clear);
  return run;
}

interface Snapshot {
  lineId: string;
  voice: VoiceKey;
  audio: PhoneAudio | null;
  texts: Record<string, string>;
}

async function snapshot(orgId: string): Promise<Snapshot | null> {
  const first = await readItemsBatch({
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "voice", "audio", "greeting_text", "after_hours_text"], limit: 1 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "active_addons"], limit: 1 },
  } as never);
  const line = first.line?.[0];
  const org = first.org?.[0];
  if (!line || !org) return null;
  if (!phoneAddonsOf(org.active_addons).phone_voice || !isCustomVoice(line.voice) || !isVoiceKey(line.voice)) return null;
  const more = await readItemsBatch({
    entries: { collection: "phone_directory_entries", filter: { line: { _eq: line.id }, active: { _eq: true } }, fields: ["id", "menu_key", "label", "active", "date_created"], limit: -1 },
  } as never);
  const menu = resolveMenu((more.entries ?? []) as PhoneEntryRow[]);
  const texts = promptTexts({
    community: String(org.name ?? ""),
    greeting: line.greeting_text,
    afterHours: line.after_hours_text,
    entries: menu.map((e) => ({ id: e.id, key: e.menu_key, label: e.label })),
  });
  return { lineId: String(line.id), voice: line.voice as VoiceKey, audio: (line.audio ?? null) as PhoneAudio | null, texts };
}

const itemsOf = (audio: PhoneAudio | null | undefined) => audio?.items ?? {};
const filesOf = (audio: PhoneAudio | null | undefined) => Object.values(itemsOf(audio)).map((i) => i?.file).filter((f): f is string => typeof f === "string" && !!f);

/** Run `fn` over `list`, two at a time. */
async function twoAtATime<T>(list: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await fn(list[next++]!);
  };
  await Promise.all([worker(), worker()]);
}

/** One pass. True when the texts changed while it ran and another pass is due. */
async function renderOnce(orgId: string): Promise<boolean> {
  const snap = await snapshot(orgId);
  if (!snap) return false;
  const { voice, texts } = snap;
  const old = snap.audio && snap.audio.model === AUDIO_MODEL ? itemsOf(snap.audio) : {};

  const items: Record<string, AudioItem> = {};
  const todo: string[] = [];
  for (const [key, text] of Object.entries(texts)) {
    const held = old[key];
    if (held && held.voice === voice && held.text === text && held.file) items[key] = held;
    else todo.push(key);
  }

  const failed: string[] = [];
  const made: string[] = [];
  if (todo.length && !voiceConfigured()) {
    console.warn("[phone-voice] no ElevenLabs key; prompts stay in the standard voice");
    failed.push(...todo);
  } else {
    await twoAtATime(todo, async (key) => {
      try {
        const bytes = await renderSpeech(voice as Exclude<VoiceKey, "standard">, texts[key]!);
        const file = await storePromptFile(orgId, bytes, `${snap.lineId}-${key}`);
        made.push(file);
        items[key] = { voice, text: texts[key]!, file };
      } catch (e: any) {
        console.warn("[phone-voice] a prompt was not rendered:", key.startsWith("entry:") ? "entry" : key, e?.message ?? String(e));
        failed.push(key);
      }
    });
  }

  const next: PhoneAudio = { model: AUDIO_MODEL, items, failed: Object.keys(texts).filter((k) => failed.includes(k)) };
  const unchanged = !todo.length && snap.audio?.model === AUDIO_MODEL && JSON.stringify(snap.audio?.items ?? {}) === JSON.stringify(items) && (snap.audio?.failed ?? []).length === 0;
  if (unchanged && Object.keys(old).length === Object.keys(items).length) return false;

  try {
    await getTypedDirectus().request((updateItem as any)("phone_lines", snap.lineId, { audio: next }));
  } catch (e) {
    await deletePromptFiles(made);
    throw e;
  }

  // Files nothing points to now: the ones this pass replaced, and any it made that another save has since outdone.
  const after = await snapshotAudio(snap.lineId);
  const keep = new Set(filesOf(after ?? next));
  await deletePromptFiles([...filesOf(snap.audio), ...made].filter((f) => !keep.has(f)));

  // The texts or the voice changed while this pass ran: go round again.
  const again = await snapshot(orgId);
  return !!again && (again.voice !== voice || JSON.stringify(again.texts) !== JSON.stringify(texts));
}

async function snapshotAudio(lineId: string): Promise<PhoneAudio | null> {
  try {
    const out = await readItemsBatch({ line: { collection: "phone_lines", filter: { id: { _eq: lineId } }, fields: ["id", "audio"], limit: 1 } } as never);
    return (out.line?.[0]?.audio ?? null) as PhoneAudio | null;
  } catch {
    return null;
  }
}

// ---- Preview ----------------------------------------------------------------------

/** The one fixed sentence a preview speaks (§13.6). Never community text. */
export const PREVIEW_TEXT = "Thank you for calling. To reach the board, press 1.";

const previews = new Map<string, Buffer>();

/** The preview for one custom voice, rendered once and kept in memory. */
export async function previewVoice(voice: Exclude<VoiceKey, "standard">): Promise<Buffer> {
  const held = previews.get(voice);
  if (held) return held;
  const bytes = await renderSpeech(voice, PREVIEW_TEXT);
  previews.set(voice, bytes);
  return bytes;
}

/** For tests. */
export function forgetPreviews(): void {
  previews.clear();
}
