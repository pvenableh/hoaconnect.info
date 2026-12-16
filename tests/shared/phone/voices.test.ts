import { describe, expect, it } from "vitest";
import { isCustomVoice, isVoiceKey, VOICE_KEYS, voiceLabel } from "#core/shared/phone/voices";

describe("voices", () => {
  it("lists the standard voice and four custom ones", () => {
    expect(VOICE_KEYS).toEqual(["standard", "us-woman", "us-man", "gb-woman", "gb-man"]);
    expect(voiceLabel("gb-man")).toBe("Man, British");
  });
  it("knows a key and whether it needs the add-on", () => {
    expect(isVoiceKey("us-man")).toBe(true);
    expect(isVoiceKey("peter")).toBe(false);
    expect(isVoiceKey(null)).toBe(false);
    expect(isCustomVoice("standard")).toBe(false);
    expect(isCustomVoice("us-woman")).toBe(true);
    expect(isCustomVoice("peter")).toBe(false);
  });
});
