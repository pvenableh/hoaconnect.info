/**
 * Read aloud and dictation (C10), with the browser's speech APIs stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { useSpeechOutput } from "#core/app/composables/useSpeechOutput";
import { useSpeechInput } from "#core/app/composables/useSpeechInput";

function mountWith<T>(setup: () => T) {
  let api!: T;
  const app = createApp(defineComponent({ setup() { api = setup(); return () => h("div"); } }));
  const el = document.createElement("div");
  app.mount(el);
  return { api: () => api, unmount: () => app.unmount() };
}

class FakeUtterance {
  voice: any = null;
  lang = "";
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

let spoken: FakeUtterance[];
let cancels: number;
let voices: any[];
const listeners: Record<string, () => void> = {};

function stubSynthesis() {
  spoken = [];
  cancels = 0;
  voices = [{ voiceURI: "a", lang: "en-US", localService: true, default: true }];
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  (window as any).SpeechSynthesisUtterance = FakeUtterance;
  (window as any).speechSynthesis = {
    speak: (u: FakeUtterance) => spoken.push(u),
    cancel: () => void cancels++,
    getVoices: () => voices,
    addEventListener: (n: string, f: () => void) => (listeners[n] = f),
    removeEventListener: (n: string) => delete listeners[n],
  };
}
function removeSynthesis() {
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
};

describe("useSpeechOutput", () => {
  beforeEach(stubSynthesis);
  afterEach(() => {
    removeSynthesis();
  });

  it("is absent until mounted, present where supported", async () => {
    const m = mountWith(() => useSpeechOutput());
    await nextTick();
    expect(m.api().supported.value).toBe(true);
    m.unmount();
  });

  it("is absent where the browser has no voice", async () => {
    removeSynthesis();
    const m = mountWith(() => useSpeechOutput());
    await nextTick();
    expect(m.api().supported.value).toBe(false);
    m.api().speak("hello", "k");
    expect(m.api().speakingKey.value).toBeNull();
    m.unmount();
  });

  it("speaks clean text, one reply at a time, and a second press stops it", async () => {
    const m = mountWith(() => useSpeechOutput());
    const s = m.api();
    s.toggle("**Hi** there [Bylaws §1]. See https://x.test", "a");
    await flush();
    expect(s.speakingKey.value).toBe("a");
    expect(spoken[0]!.text).toBe("Hi there. See.");
    s.toggle("Other reply.", "b");
    await flush();
    expect(s.speakingKey.value).toBe("b");
    s.toggle("Other reply.", "b");
    expect(s.speakingKey.value).toBeNull();
    expect(cancels).toBeGreaterThan(1);
    m.unmount();
  });

  it("speaks a long reply as a chain and clears when the last piece ends", async () => {
    const m = mountWith(() => useSpeechOutput());
    const s = m.api();
    s.speak(Array.from({ length: 20 }, (_, i) => `Sentence ${i} is here for you.`).join(" "), "long");
    await flush();
    let n = 0;
    while (spoken.length > n) {
      const u = spoken[n++]!;
      expect(u.text.length).toBeLessThanOrEqual(200);
      u.onend?.();
    }
    expect(n).toBeGreaterThan(2);
    expect(s.speakingKey.value).toBeNull();
    m.unmount();
  });

  it("waits briefly for voices that load late", async () => {
    voices = [];
    const m = mountWith(() => useSpeechOutput());
    m.api().speak("Late voices.", "k");
    await flush();
    expect(spoken).toHaveLength(0);
    voices = [{ voiceURI: "b", lang: "en-US", localService: true, default: false }];
    listeners.voiceschanged!();
    await flush();
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.voice.voiceURI).toBe("b");
    m.unmount();
  });

  it("stops on unmount and on pagehide", async () => {
    const m = mountWith(() => useSpeechOutput());
    m.api().speak("Talking.", "k");
    await flush();
    window.dispatchEvent(new Event("pagehide"));
    expect(m.api().speakingKey.value).toBeNull();
    m.api().speak("Again.", "k2");
    await flush();
    m.unmount();
    expect(m.api().speakingKey.value).toBeNull();
  });
});

class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  aborted = 0;
  stopped = 0;
  constructor() {
    FakeRecognition.last = this;
  }
  start() { this.started++; }
  stop() { this.stopped++; this.onend?.(); }
  abort() { this.aborted++; this.onend?.(); }
  say(text: string, final = true) {
    this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: final })] });
  }
}

describe("useSpeechInput", () => {
  afterEach(() => {
    delete (window as any).webkitSpeechRecognition;
    delete (window as any).SpeechRecognition;
    FakeRecognition.last = null;
  });

  it("is absent where the browser has no recognition", async () => {
    const m = mountWith(() => useSpeechInput());
    await nextTick();
    expect(m.api().supported.value).toBe(false);
    m.api().start();
    expect(m.api().listening.value).toBe(false);
    m.unmount();
  });

  it("listens, hands the words over once, and never sends by itself", async () => {
    (window as any).webkitSpeechRecognition = FakeRecognition;
    const heard: string[] = [];
    const m = mountWith(() => useSpeechInput({ onText: (t) => heard.push(t) }));
    await nextTick();
    const d = m.api();
    expect(d.supported.value).toBe(true);
    d.start();
    expect(d.listening.value).toBe(true);
    FakeRecognition.last!.say("when is", false);
    expect(d.interim.value).toBe("when is");
    FakeRecognition.last!.say("when is the meeting", true);
    expect(heard).toEqual([]);
    d.stop();
    expect(heard).toEqual(["when is the meeting"]);
    expect(d.listening.value).toBe(false);
    m.unmount();
  });

  it("keeps interim words when the browser never marks them final", async () => {
    (window as any).SpeechRecognition = FakeRecognition;
    const heard: string[] = [];
    const m = mountWith(() => useSpeechInput({ onText: (t) => heard.push(t) }));
    await nextTick();
    m.api().start();
    FakeRecognition.last!.say("only guessed", false);
    m.api().stop();
    expect(heard).toEqual(["only guessed"]);
    m.unmount();
  });

  it("reports a refused permission and a silent try", async () => {
    (window as any).webkitSpeechRecognition = FakeRecognition;
    const m = mountWith(() => useSpeechInput());
    await nextTick();
    m.api().start();
    FakeRecognition.last!.onerror?.({ error: "not-allowed" });
    FakeRecognition.last!.onend?.();
    expect(m.api().error.value).toBe("not-allowed");
    m.api().start();
    expect(m.api().error.value).toBeNull();
    FakeRecognition.last!.onend?.();
    expect(m.api().error.value).toBe("no-speech");
    m.unmount();
  });

  it("abort and unmount deliver nothing", async () => {
    (window as any).webkitSpeechRecognition = FakeRecognition;
    const heard: string[] = [];
    const m = mountWith(() => useSpeechInput({ onText: (t) => heard.push(t) }));
    await nextTick();
    m.api().start();
    FakeRecognition.last!.say("never sent", true);
    m.api().abort();
    expect(FakeRecognition.last!.aborted).toBe(1);
    expect(m.api().listening.value).toBe(false);
    m.api().start();
    FakeRecognition.last!.say("also dropped", true);
    m.unmount();
    expect(FakeRecognition.last!.aborted).toBe(1);
    expect(heard).toEqual([]);
  });
});
