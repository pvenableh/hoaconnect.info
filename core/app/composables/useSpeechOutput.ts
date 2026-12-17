/**
 * useSpeechOutput: read an assistant reply aloud with the device's own voice
 * (docs/plan-ai-companion.md §3.8). `speechSynthesis` only: nothing is sent
 * anywhere, nothing is bought, no model is called.
 *
 * Module-level state, so one reply speaks at a time across the app. `speakingKey`
 * says which reply is talking, so its button can turn into Stop. A reply is
 * spoken as a chain of short pieces (`speechChunks`) because some browsers cut
 * a long utterance off. Chrome fills its voice list late, so a first press waits
 * a moment for `voiceschanged` rather than speaking in the wrong voice.
 *
 * `supported` is false until the component has mounted, so server and first
 * client render match; the buttons are absent, not disabled, where it stays false.
 */
import { getCurrentInstance, onBeforeUnmount, onMounted, ref } from "vue";
import { speechChunks, speechText } from "#core/shared/ai/speech-text";

const speakingKey = ref<string | null>(null);
/** Bumped by every stop: a piece from an older run does nothing. */
let generation = 0;
// Held so the browser does not collect an utterance part way through speaking it.
const held = new Set<SpeechSynthesisUtterance>();
let leaveWatched = false;

export function speechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
}

/** The best voice for `lang`: on-device first, then the OS default, then any match. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const want = lang.toLowerCase().replace("_", "-");
  const base = want.split("-")[0];
  const exact = voices.filter((v) => v.lang?.toLowerCase().replace("_", "-") === want);
  const sameBase = voices.filter((v) => v.lang?.toLowerCase().split(/[-_]/)[0] === base);
  for (const pool of [exact, sameBase]) {
    const local = pool.filter((v) => v.localService);
    const pick = local.find((v) => v.default) || local[0] || pool.find((v) => v.default) || pool[0];
    if (pick) return pick;
  }
  return voices.find((v) => v.default) || null;
}

function stop() {
  generation += 1;
  speakingKey.value = null;
  held.clear();
  if (speechSynthesisSupported()) window.speechSynthesis.cancel();
}

/** Resolves once the voice list has loaded, or after a short wait on a device that never fills it. */
function voicesReady(): Promise<void> {
  const synth = window.speechSynthesis;
  if (synth.getVoices().length || typeof synth.addEventListener !== "function") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      synth.removeEventListener("voiceschanged", done);
      resolve();
    };
    const timer = setTimeout(done, 600);
    synth.addEventListener("voiceschanged", done);
  });
}

function speak(markdown: string, key: string) {
  if (!speechSynthesisSupported()) return;
  const pieces = speechChunks(speechText(markdown));
  stop();
  if (!pieces.length) return;
  const gen = generation;
  speakingKey.value = key;
  const finish = () => {
    if (gen !== generation) return;
    speakingKey.value = null;
    held.clear();
  };
  const say = (i: number) => {
    if (gen !== generation) return;
    if (i >= pieces.length) return finish();
    const synth = window.speechSynthesis;
    const lang = navigator.language || "en-US";
    const u = new SpeechSynthesisUtterance(pieces[i]!);
    u.lang = lang;
    const voice = pickVoice(synth.getVoices(), lang);
    if (voice) u.voice = voice;
    u.onend = () => say(i + 1);
    u.onerror = finish;
    held.clear();
    held.add(u);
    synth.speak(u);
  };
  void voicesReady().then(() => say(0));
}

function toggle(markdown: string, key: string) {
  if (speakingKey.value === key) stop();
  else speak(markdown, key);
}

export function useSpeechOutput() {
  const supported = ref(false);
  const detect = () => {
    supported.value = speechSynthesisSupported();
    // Leaving or reloading the page must not leave a voice talking.
    if (supported.value && !leaveWatched) {
      leaveWatched = true;
      window.addEventListener("pagehide", stop);
    }
  };
  if (getCurrentInstance()) {
    onMounted(detect);
    onBeforeUnmount(stop);
  } else {
    detect();
  }
  return {
    /** False on the server and before mount; false for good where the browser has no voice. */
    supported,
    /** The key of the reply being read, or null. */
    speakingKey,
    speak,
    stop,
    toggle,
  };
}
