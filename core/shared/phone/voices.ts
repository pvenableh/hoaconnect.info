/**
 * The voices a community may pick for its phone line (docs/spec-phone-line.md
 * §13.1). Keys and labels only: the ElevenLabs ids live on the server in
 * `phone-voice.ts`. Pure.
 */

export const STANDARD_VOICE_KEY = "standard" as const;

export const VOICES = [
  { key: "standard", label: "Standard voice" },
  { key: "us-woman", label: "Woman, American" },
  { key: "us-man", label: "Man, American" },
  { key: "gb-woman", label: "Woman, British" },
  { key: "gb-man", label: "Man, British" },
] as const;

export type VoiceKey = (typeof VOICES)[number]["key"];

export const VOICE_KEYS: readonly VoiceKey[] = VOICES.map((v) => v.key);

/** Stored in `phone_lines.audio.model`; a change re-renders every prompt (§13.3). */
export const AUDIO_MODEL = "eleven_multilingual_v2/mp3_44100_128/v1";

export function isVoiceKey(value: unknown): value is VoiceKey {
  return typeof value === "string" && (VOICE_KEYS as readonly string[]).includes(value);
}

/** True for any voice that needs the `phone_voice` add-on. */
export function isCustomVoice(value: unknown): boolean {
  return isVoiceKey(value) && value !== STANDARD_VOICE_KEY;
}

export function voiceLabel(key: VoiceKey): string {
  return VOICES.find((v) => v.key === key)?.label ?? key;
}
