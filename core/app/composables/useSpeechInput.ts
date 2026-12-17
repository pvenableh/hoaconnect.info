/**
 * useSpeechInput: dictation for the assistant's composer (docs/plan-ai-companion.md §3.8).
 *
 * The browser's own `SpeechRecognition` (`webkitSpeechRecognition` in Safari and
 * Chrome). Nothing from our code sends audio anywhere. The recognition itself is
 * the browser's: Chrome may stream the audio to its maker's speech service, and
 * Safari may use Apple's dictation. So callers must say "your browser's speech
 * recognition", never "audio stays on your device".
 *
 * It never sends anything: `onText` receives what was heard once an utterance
 * ends, and the host puts it in the input for the person to check. One utterance
 * per `start()`. `supported` is false until after mount (hydration matches) and
 * stays false where the browser has none: the mic is absent, not disabled.
 */
import { getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => SpeechRecognitionLike;

export function speechRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as RecognitionCtor | null;
}

export function useSpeechInput(options: { onText?: (heard: string) => void } = {}) {
  const supported = ref(false);
  const listening = ref(false);
  /** Words still being guessed, shown while listening. */
  const interim = ref("");
  /** The recogniser's error code (`not-allowed`, `no-speech`, ...) from the last try, else null. */
  const error = ref<string | null>(null);
  const rec = shallowRef<SpeechRecognitionLike | null>(null);

  const detect = () => {
    supported.value = !!speechRecognitionCtor();
  };

  function start() {
    const Recognition = speechRecognitionCtor();
    if (!Recognition || listening.value) return;
    error.value = null;
    interim.value = "";
    const r = new Recognition();
    r.lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let final = "";
    r.onresult = (e: any) => {
      let fin = "";
      let mid = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        const t = res[0]?.transcript ?? "";
        if (res.isFinal) fin += t;
        else mid += t;
      }
      final = fin.trim();
      interim.value = mid.trim();
    };
    r.onerror = (e: any) => {
      const code = e?.error || "unknown";
      if (code !== "aborted") error.value = code;
    };
    r.onend = () => {
      if (rec.value !== r) return;
      // Safari can end without marking anything final: keep what was heard.
      const heard = (final || interim.value).trim();
      rec.value = null;
      listening.value = false;
      interim.value = "";
      if (heard) options.onText?.(heard);
      else if (!error.value) error.value = "no-speech";
    };
    rec.value = r;
    listening.value = true;
    try {
      r.start();
    } catch (err: any) {
      rec.value = null;
      listening.value = false;
      error.value = err?.name === "NotAllowedError" ? "not-allowed" : "start-failed";
    }
  }

  /** The person is done talking: what was heard so far is delivered. */
  function stop() {
    rec.value?.stop();
  }

  /** Drop the utterance, deliver nothing (send, close, a reply streaming, unmount). */
  function abort() {
    const r = rec.value;
    if (!r) return;
    rec.value = null;
    listening.value = false;
    interim.value = "";
    r.abort();
  }

  function clearError() {
    error.value = null;
  }

  if (getCurrentInstance()) {
    onMounted(detect);
    onBeforeUnmount(abort);
  } else {
    detect();
  }

  return { supported, listening, interim, error, start, stop, abort, clearError };
}
