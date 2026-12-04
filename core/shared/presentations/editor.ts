/**
 * The deck editor's state and writes (docs/spec-meeting-presentations.md),
 * with no Vue and no fetch of its own: the composable hands it a `request`
 * and a place to keep state, so the order of sends, what a failure keeps and
 * what a reorder rolls back are testable without a browser.
 */
import { MAX_SLIDES_PER_DECK, MAX_SLIDE_IMAGE_BYTES } from "./slides";

export interface EditorDeck {
  id: string;
  title: string;
  description: string | null;
  status: "draft" | "published";
  show_before_meeting: boolean;
  meetings?: Array<{ id: string; title: string | null; meeting_date: string | null; is_published: boolean }>;
}

export interface EditorSlide {
  id: string;
  sort: number;
  kind: string;
  file: string | null;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  live_ref: string | null;
}

export interface UploadProgress {
  /** Images sent so far, stored or not. */
  done: number;
  total: number;
  /** One line per image that was not stored, by its name. */
  failed: Array<{ name: string; message: string }>;
}

export interface EditorState {
  deck: EditorDeck | null;
  slides: EditorSlide[];
  upload: UploadProgress | null;
}

export type EditorRequest = (path: string, init?: { method?: string; body?: unknown; query?: Record<string, unknown> }) => Promise<any>;

export const SLIDE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const SLIDE_IMAGE_ACCEPT = SLIDE_IMAGE_TYPES.join(",");

/** Why a picked file is not sent, or null. The server checks again by the bytes. */
export function slideFileProblem(file: { type?: string; size: number }): string | null {
  if (!(SLIDE_IMAGE_TYPES as readonly string[]).includes(file.type ?? "")) return "Not a JPEG, PNG or WebP image.";
  if (file.size > MAX_SLIDE_IMAGE_BYTES) return "Over 4 MB. Save a smaller copy and try again.";
  return null;
}

/** The message a failed request carries, or a fallback. */
export function requestMessage(e: any, fallback: string): string {
  return e?.data?.message || e?.statusMessage || e?.message || fallback;
}

export function createPresentationEditor(opts: { state: EditorState; orgId: () => string | null; id: () => string; request: EditorRequest }) {
  const { state, request } = opts;
  const base = () => `/api/org/presentations/${opts.id()}`;
  const org = () => {
    const orgId = opts.orgId();
    if (!orgId) throw new Error("No organization selected");
    return orgId;
  };

  async function load(): Promise<void> {
    const res = await request(base(), { query: { orgId: org() } });
    state.deck = res.presentation;
    state.slides = res.slides ?? [];
  }

  /** Change the deck. State follows the server's answer, so a refusal changes nothing. */
  async function patch(change: Partial<Pick<EditorDeck, "title" | "description" | "status" | "show_before_meeting">>): Promise<void> {
    const res = await request(base(), { method: "PATCH", body: { orgId: org(), ...change } });
    if (state.deck) state.deck = { ...state.deck, ...res.presentation };
  }

  /**
   * Send images one at a time, in the order given; each success appends to
   * the deck. A file that is refused or fails is listed and the rest still
   * go: nothing stored is rolled back. Stops at the deck's limit.
   */
  async function uploadImages(files: readonly File[]): Promise<UploadProgress> {
    const progress: UploadProgress = { done: 0, total: files.length, failed: [] };
    state.upload = progress;
    try {
      for (const file of files) {
        const problem =
          state.slides.length >= MAX_SLIDES_PER_DECK ? `A presentation holds at most ${MAX_SLIDES_PER_DECK} slides.` : slideFileProblem(file);
        if (problem) {
          progress.failed.push({ name: file.name, message: problem });
        } else {
          try {
            const form = new FormData();
            // Fields before the file: the server reads them first.
            form.append("orgId", org());
            form.append("file", file, file.name);
            const res = await request(`${base()}/slides`, { method: "POST", body: form });
            state.slides = [...state.slides, res.slide];
          } catch (e) {
            progress.failed.push({ name: file.name, message: requestMessage(e, "Couldn't upload this image.") });
          }
        }
        progress.done += 1;
        state.upload = { ...progress, failed: [...progress.failed] };
      }
      return progress;
    } finally {
      state.upload = null;
    }
  }

  /** A live slide at the end: `ref` is the record it shows (a poll of this community). */
  async function addLiveSlide(kind: string, ref: string): Promise<EditorSlide> {
    if (state.slides.length >= MAX_SLIDES_PER_DECK) throw new Error(`A presentation holds at most ${MAX_SLIDES_PER_DECK} slides.`);
    const res = await request(`${base()}/slides/live`, { method: "POST", body: { orgId: org(), kind, ref } });
    state.slides = [...state.slides, res.slide];
    return res.slide;
  }

  async function saveAltText(slideId: string, altText: string): Promise<void> {
    const res = await request(`${base()}/slides/${slideId}`, { method: "PATCH", body: { orgId: org(), alt_text: altText.trim() || null } });
    state.slides = state.slides.map((s) => (s.id === slideId ? { ...s, alt_text: res.slide.alt_text } : s));
  }

  async function removeSlide(slideId: string): Promise<void> {
    await request(`${base()}/slides/${slideId}`, { method: "DELETE", query: { orgId: org() } });
    state.slides = state.slides.filter((s) => s.id !== slideId);
  }

  /** Show the new order at once; put the old one back if the server refuses it. */
  async function reorder(next: readonly EditorSlide[]): Promise<void> {
    const previous = state.slides;
    if (next.length === previous.length && next.every((s, i) => s.id === previous[i]?.id)) return;
    state.slides = next.map((s, i) => ({ ...s, sort: i + 1 }));
    try {
      await request(`${base()}/slides/order`, { method: "PUT", body: { orgId: org(), ids: next.map((s) => s.id) } });
    } catch (e) {
      state.slides = previous;
      throw e;
    }
  }

  async function removeDeck(): Promise<void> {
    await request(base(), { method: "DELETE", query: { orgId: org() } });
    state.deck = null;
    state.slides = [];
  }

  return { load, patch, uploadImages, addLiveSlide, saveAltText, removeSlide, reorder, removeDeck };
}
