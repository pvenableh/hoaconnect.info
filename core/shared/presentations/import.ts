/**
 * PDF import (docs/spec-meeting-presentations.md, "PDF import"): the run, with
 * no pdf.js, no Vue and no fetch of its own. The composable hands it a way to
 * open a file (page count, render one page) and a `request`, so the refusals,
 * the order of sends, cancel and "Retry from page N" are testable without a
 * browser. The PDF itself is never sent: only one image per page.
 */
import { MAX_ALT_TEXT_LENGTH, MAX_DECK_TITLE_LENGTH, MAX_IMPORT_PAGES, MAX_SLIDES_PER_DECK } from "./slides";
import { failureReason } from "../failure-reason";
import { type EditorRequest, type EditorSlide } from "./editor";

export const PDF_ACCEPT = "application/pdf,.pdf";
/** Long edge of a rendered page, in pixels. */
export const IMPORT_PAGE_LONG_EDGE = 1920;
export const IMPORT_JPEG_QUALITY = 0.85;

export function isPdfFile(file: { name?: string; type?: string }): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name ?? "");
}

/** A deck title from the file name: no extension, separators read as spaces. */
export function deckTitleFromFileName(name: string): string {
  const title = name
    .replace(/\.pdf$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (title || "Imported presentation").slice(0, MAX_DECK_TITLE_LENGTH);
}

/**
 * The first 2000 characters of a page's text on one line, spaces collapsed;
 * null when it has none. One line because alt text is read as one, and a
 * multipart field would turn each line break into CRLF.
 */
export function altTextFromPageText(text: string | null | undefined): string | null {
  if (!text) return null;
  const clean = text.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, MAX_ALT_TEXT_LENGTH) : null;
}

/** Why a PDF of this many pages is refused before any page is sent, or null. */
export function importPageCountProblem(pageCount: number): string | null {
  if (pageCount < 1) return "This PDF has no pages.";
  if (pageCount > MAX_IMPORT_PAGES) return `This PDF has ${pageCount} pages. Import at most ${MAX_IMPORT_PAGES} pages at a time: split it and import each part.`;
  return null;
}

/** Why the pages would not fit the deck, naming how many do, or null. */
export function importRoomProblem(pageCount: number, slidesInDeck: number): string | null {
  const room = Math.max(0, MAX_SLIDES_PER_DECK - slidesInDeck);
  if (pageCount <= room) return null;
  if (room === 0) return `This presentation already has ${MAX_SLIDES_PER_DECK} slides, the most it can hold.`;
  return `This PDF has ${pageCount} pages, but only ${room} more ${room === 1 ? "slide fits" : "slides fit"} in this presentation (at most ${MAX_SLIDES_PER_DECK}).`;
}

/** pdf.js refuses a protected file with a PasswordException. */
export function isPasswordError(e: unknown): boolean {
  return (e as { name?: string } | null)?.name === "PasswordException";
}

/**
 * A request that got no answer (a dropped connection) says so plainly rather
 * than with the fetch library's own text; a server refusal keeps its message.
 */
export function importErrorMessage(e: any, page: number): string {
  if (e?.name === "FetchError" && e?.data == null && e?.statusCode == null) return "The connection dropped. Check it and retry.";
  return failureReason(e, `Couldn't import page ${page}.`);
}

export const PASSWORD_MESSAGE = "This PDF is password-protected. Save a copy without a password and import that.";

export interface RenderedImportPage {
  image: Blob;
  /** The page's text layer, or null. Cut to alt text here. */
  text: string | null;
}

export interface OpenedPdf {
  pageCount: number;
  render: (pageNumber: number) => Promise<RenderedImportPage>;
  close: () => void;
}

export type ImportStatus = "running" | "done" | "cancelled" | "failed";

export interface ImportState {
  fileName: string;
  deckId: string;
  total: number;
  /** The page being rendered and sent now, from 1. */
  page: number;
  /** Pages stored in this import, across retries. */
  stored: number;
  status: ImportStatus;
  /** Set once Cancel is pressed; the run stops after the current page. */
  cancelling: boolean;
  /** The page that failed, for "Retry from page N". */
  failedPage: number | null;
  error: string | null;
}

/** A refusal before anything is created or sent. */
export class ImportRefused extends Error {
  override name = "ImportRefused";
}

export interface ImportTarget {
  deckId: string;
  slidesInDeck: number;
}

export function importProgressLabel(state: Pick<ImportState, "page" | "total">): string {
  return `Page ${state.page} of ${state.total}`;
}

export function createPresentationImport(opts: {
  /** Where progress is kept; the composable passes a reactive ref setter. */
  setState: (state: ImportState | null) => void;
  orgId: () => string | null;
  request: EditorRequest;
  open: (file: File) => Promise<OpenedPdf>;
}) {
  let doc: OpenedPdf | null = null;
  let current: ImportState | null = null;
  let onSlide: (slide: EditorSlide) => void = () => {};

  const publish = () => opts.setState(current ? { ...current } : null);
  const org = () => {
    const orgId = opts.orgId();
    if (!orgId) throw new Error("No organization selected");
    return orgId;
  };

  function close() {
    doc?.close();
    doc = null;
    current = null;
    publish();
  }

  /** Send pages from `from` to the end, one at a time, in order. Nothing stored is rolled back. */
  async function runFrom(from: number): Promise<ImportState> {
    const state = current!;
    state.status = "running";
    state.failedPage = null;
    state.error = null;
    for (let page = from; page <= state.total; page++) {
      if (state.cancelling) {
        state.status = "cancelled";
        state.cancelling = false;
        state.failedPage = page;
        publish();
        return { ...state };
      }
      state.page = page;
      publish();
      try {
        const rendered = await doc!.render(page);
        const form = new FormData();
        // Fields before the file: the server reads them first.
        form.append("orgId", org());
        const alt = altTextFromPageText(rendered.text);
        if (alt) form.append("alt_text", alt);
        form.append("file", new File([rendered.image], `page-${page}.jpg`, { type: "image/jpeg" }));
        const res = await opts.request(`/api/org/presentations/${state.deckId}/slides`, { method: "POST", body: form });
        state.stored += 1;
        onSlide(res.slide);
      } catch (e) {
        state.status = "failed";
        state.failedPage = page;
        state.error = importErrorMessage(e, page);
        publish();
        return { ...state };
      }
    }
    state.status = "done";
    state.cancelling = false;
    publish();
    return { ...state };
  }

  /**
   * Open the file, refuse it (too many pages, password) before `target` runs,
   * then let `target` name the deck (an existing one, or one it creates),
   * refuse it if the pages would not fit, and send every page.
   * Throws ImportRefused for a refusal; anything `target` throws passes through.
   */
  async function start(file: File, target: () => Promise<ImportTarget>, handlers: { onSlide?: (slide: EditorSlide) => void } = {}): Promise<ImportState> {
    if (current?.status === "running") throw new ImportRefused("An import is already running.");
    close();
    if (!isPdfFile(file)) throw new ImportRefused("Not a PDF file.");
    let opened: OpenedPdf;
    try {
      opened = await opts.open(file);
    } catch (e) {
      if (isPasswordError(e)) throw new ImportRefused(PASSWORD_MESSAGE);
      throw new ImportRefused("Couldn't read this PDF. It may be damaged.");
    }
    const countProblem = importPageCountProblem(opened.pageCount);
    if (countProblem) {
      opened.close();
      throw new ImportRefused(countProblem);
    }
    let deck: ImportTarget;
    try {
      deck = await target();
    } catch (e) {
      opened.close();
      throw e;
    }
    const roomProblem = importRoomProblem(opened.pageCount, deck.slidesInDeck);
    if (roomProblem) {
      opened.close();
      throw new ImportRefused(roomProblem);
    }
    doc = opened;
    onSlide = handlers.onSlide ?? (() => {});
    current = {
      fileName: file.name,
      deckId: deck.deckId,
      total: opened.pageCount,
      page: 1,
      stored: 0,
      status: "running",
      cancelling: false,
      failedPage: null,
      error: null,
    };
    return runFrom(1);
  }

  /** Stop after the page being sent now. */
  function cancel() {
    if (current?.status !== "running") return;
    current.cancelling = true;
    publish();
  }

  /** After a failure or a cancel: go on from the page that did not go. */
  async function retry(): Promise<ImportState | null> {
    if (!current || !doc || current.failedPage == null || current.status === "running") return null;
    return runFrom(current.failedPage);
  }

  return { start, cancel, retry, close };
}
