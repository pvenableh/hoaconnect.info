/**
 * PDF import (core/shared/presentations/import.ts): a PDF over 100 pages and a
 * protected one are refused before anything is created or sent, an import
 * that would pass the deck's 200 slides is refused naming how many fit,
 * pages go one at a time and in order with their text as alt text, Cancel
 * stops after the current page, and a failure keeps what was stored and
 * retries from the page that failed. The PDF itself is never sent.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  ImportRefused,
  PASSWORD_MESSAGE,
  altTextFromPageText,
  createPresentationImport,
  deckTitleFromFileName,
  importErrorMessage,
  importPageCountProblem,
  importProgressLabel,
  importRoomProblem,
  isPdfFile,
  type ImportState,
  type OpenedPdf,
} from "#core/shared/presentations/import";
import { MAX_IMPORT_PAGES, MAX_SLIDES_PER_DECK } from "#core/shared/presentations/slides";

const ORG = "org-1";
const DECK = "deck-1";
const pdf = (name = "Budget 2027.pdf") => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: "application/pdf" });

type Sent = { path: string; method: string; orgId: string; alt: string | null; fileName: string; type: string };
let sent: Sent[];
let rendered: number[];
let closed: number;
let states: Array<ImportState | null>;
let failOn: Set<number>;
let onRender: (page: number) => void;
let openFile: (file: File) => Promise<OpenedPdf>;

const fakePdf = (pageCount: number, text: (page: number) => string | null = (p) => `Page ${p} text`): OpenedPdf => ({
  pageCount,
  render: async (page) => {
    rendered.push(page);
    onRender(page);
    return { image: new Blob([new Uint8Array(10)], { type: "image/jpeg" }), text: text(page) };
  },
  close: () => {
    closed += 1;
  },
});

const runner = () =>
  createPresentationImport({
    setState: (s) => states.push(s),
    orgId: () => ORG,
    open: (file) => openFile(file),
    request: async (path, init) => {
      const form = init!.body as FormData;
      const file = form.get("file") as File;
      const page = sent.length + 1;
      const call: Sent = {
        path,
        method: init!.method!,
        orgId: String(form.get("orgId")),
        alt: (form.get("alt_text") as string | null) ?? null,
        fileName: file.name,
        type: file.type,
      };
      if (failOn.has(Number(/page-(\d+)/.exec(file.name)?.[1]))) {
        failOn.clear();
        throw { data: { message: "Network dropped" } };
      }
      sent.push(call);
      return { slide: { id: `s-${page}`, sort: page, kind: "image", file: `f-${page}`, width: 1920, height: 1080, alt_text: call.alt, live_ref: null } };
    },
  });

const existing = (slidesInDeck = 0) => async () => ({ deckId: DECK, slidesInDeck });

beforeEach(() => {
  sent = [];
  rendered = [];
  closed = 0;
  states = [];
  failOn = new Set();
  onRender = () => {};
  openFile = async () => fakePdf(3);
});

describe("refusals before anything is sent", () => {
  it(`refuses a PDF over ${MAX_IMPORT_PAGES} pages, naming the count`, async () => {
    openFile = async () => fakePdf(137);
    let targeted = false;
    const run = runner();
    const err = await run.start(pdf(), async () => ((targeted = true), { deckId: DECK, slidesInDeck: 0 })).catch((e) => e);
    expect(err).toBeInstanceOf(ImportRefused);
    expect(err.message).toContain("137 pages");
    expect(targeted).toBe(false); // no deck is created for a refused file
    expect(sent).toEqual([]);
    expect(closed).toBe(1);
  });

  it(`takes exactly ${MAX_IMPORT_PAGES} pages`, () => {
    expect(importPageCountProblem(MAX_IMPORT_PAGES)).toBeNull();
    expect(importPageCountProblem(MAX_IMPORT_PAGES + 1)).toContain(`${MAX_IMPORT_PAGES + 1} pages`);
    expect(importPageCountProblem(0)).toBeTruthy();
  });

  it("refuses a password-protected PDF", async () => {
    openFile = async () => {
      throw Object.assign(new Error("No password given"), { name: "PasswordException" });
    };
    const err = await runner().start(pdf(), existing()).catch((e) => e);
    expect(err).toBeInstanceOf(ImportRefused);
    expect(err.message).toBe(PASSWORD_MESSAGE);
    expect(sent).toEqual([]);
  });

  it("refuses a file that is not a PDF without opening it", async () => {
    let opened = false;
    openFile = async () => ((opened = true), fakePdf(1));
    const err = await runner().start(new File(["x"], "slide.png", { type: "image/png" }), existing()).catch((e) => e);
    expect(err).toBeInstanceOf(ImportRefused);
    expect(opened).toBe(false);
  });

  it("refuses an import that would pass the deck's limit, naming how many pages fit", async () => {
    openFile = async () => fakePdf(24);
    const err = await runner().start(pdf(), existing(MAX_SLIDES_PER_DECK - 10)).catch((e) => e);
    expect(err).toBeInstanceOf(ImportRefused);
    expect(err.message).toContain("24 pages");
    expect(err.message).toContain("only 10 more slides fit");
    expect(sent).toEqual([]);
    expect(closed).toBe(1);
  });

  it("fits an import that fills the deck exactly, and names a full deck", () => {
    expect(importRoomProblem(10, MAX_SLIDES_PER_DECK - 10)).toBeNull();
    expect(importRoomProblem(2, MAX_SLIDES_PER_DECK - 1)).toContain("only 1 more slide fits");
    expect(importRoomProblem(1, MAX_SLIDES_PER_DECK)).toContain(`already has ${MAX_SLIDES_PER_DECK} slides`);
  });
});

describe("sending pages", () => {
  it("sends every page once, in order, as a JPEG with its text as alt text, to the deck's slide route", async () => {
    const added: string[] = [];
    const result = await runner().start(pdf(), existing(5), { onSlide: (s) => added.push(s.id) });
    expect(result.status).toBe("done");
    expect(result.stored).toBe(3);
    expect(rendered).toEqual([1, 2, 3]);
    expect(sent.map((c) => c.fileName)).toEqual(["page-1.jpg", "page-2.jpg", "page-3.jpg"]);
    expect(sent.every((c) => c.path === `/api/org/presentations/${DECK}/slides` && c.method === "POST" && c.orgId === ORG)).toBe(true);
    expect(sent.every((c) => c.type === "image/jpeg")).toBe(true);
    expect(sent.map((c) => c.alt)).toEqual(["Page 1 text", "Page 2 text", "Page 3 text"]);
    expect(added).toEqual(["s-1", "s-2", "s-3"]);
  });

  it("renders a page only after the one before it is stored", async () => {
    onRender = (page) => expect(sent.length).toBe(page - 1);
    await runner().start(pdf(), existing());
    expect(sent).toHaveLength(3);
  });

  it("reports 'Page n of total' as it goes", async () => {
    await runner().start(pdf(), existing());
    const labels = states.filter((s): s is ImportState => s?.status === "running").map(importProgressLabel);
    expect(new Set(labels)).toEqual(new Set(["Page 1 of 3", "Page 2 of 3", "Page 3 of 3"]));
  });

  it("sends a page with no text without alt text", async () => {
    openFile = async () => fakePdf(1, () => "   \n ");
    await runner().start(pdf(), existing());
    expect(sent[0]!.alt).toBeNull();
  });
});

describe("cancel", () => {
  it("stops after the current page and keeps what was stored", async () => {
    openFile = async () => fakePdf(5);
    const run = runner();
    onRender = (page) => page === 2 && run.cancel();
    const result = await run.start(pdf(), existing());
    expect(result.status).toBe("cancelled");
    expect(result.stored).toBe(2); // page 2 was underway, so it went
    expect(rendered).toEqual([1, 2]);
    expect(result.failedPage).toBe(3);
  });

  it("can go on from the next page after a cancel", async () => {
    openFile = async () => fakePdf(4);
    const run = runner();
    onRender = (page) => page === 1 && run.cancel();
    await run.start(pdf(), existing());
    onRender = () => {};
    const result = await run.retry();
    expect(result?.status).toBe("done");
    expect(rendered).toEqual([1, 2, 3, 4]);
    expect(result?.stored).toBe(4);
  });
});

describe("a failure", () => {
  it("keeps the pages stored before it and offers to retry from the failed page", async () => {
    openFile = async () => fakePdf(5);
    failOn = new Set([3]);
    const run = runner();
    const result = await run.start(pdf(), existing());
    expect(result.status).toBe("failed");
    expect(result.failedPage).toBe(3);
    expect(result.stored).toBe(2);
    expect(result.error).toBe("Network dropped");
    expect(sent.map((c) => c.fileName)).toEqual(["page-1.jpg", "page-2.jpg"]);
    expect(closed).toBe(0); // the file stays open for the retry

    const retried = await run.retry();
    expect(retried?.status).toBe("done");
    expect(retried?.stored).toBe(5);
    // Pages 1 and 2 are not sent again; 3 is tried again, then 4 and 5.
    expect(sent.map((c) => c.fileName)).toEqual(["page-1.jpg", "page-2.jpg", "page-3.jpg", "page-4.jpg", "page-5.jpg"]);
    expect(rendered).toEqual([1, 2, 3, 3, 4, 5]);
  });

  it("does nothing on retry when nothing failed", async () => {
    const run = runner();
    await run.start(pdf(), existing());
    expect(await run.retry()).toBeNull();
  });

  it("closing clears the import and the open file", async () => {
    failOn = new Set([2]);
    const run = runner();
    await run.start(pdf(), existing());
    run.close();
    expect(closed).toBe(1);
    expect(states.at(-1)).toBeNull();
    expect(await run.retry()).toBeNull();
  });
});

describe("helpers", () => {
  it("titles a new deck from the file name", () => {
    expect(deckTitleFromFileName("Budget 2027.pdf")).toBe("Budget 2027");
    expect(deckTitleFromFileName("annual_meeting__slides.PDF")).toBe("annual meeting slides");
    expect(deckTitleFromFileName(".pdf")).toBe("Imported presentation");
  });

  it("keeps the first 2000 characters of a page's text on one line, spaces collapsed", () => {
    expect(altTextFromPageText("  Budget   2027 \r\n\n  Reserves  ")).toBe("Budget 2027 Reserves");
    expect(altTextFromPageText("x".repeat(2500))).toHaveLength(2000);
    expect(altTextFromPageText(null)).toBeNull();
  });

  it("says a dropped connection plainly and keeps a server's message", () => {
    expect(importErrorMessage({ name: "FetchError", message: '[POST] "/x": <no response> Failed to fetch' }, 3)).toBe("The connection dropped. Check it and retry.");
    expect(importErrorMessage({ name: "FetchError", statusCode: 400, data: { message: "A presentation holds at most 200 slides." } }, 3)).toBe("A presentation holds at most 200 slides.");
    expect(importErrorMessage(new Error("This page is too large to store as an image."), 3)).toBe("This page is too large to store as an image.");
  });

  it("knows a PDF by type or extension", () => {
    expect(isPdfFile({ name: "a.pdf", type: "" })).toBe(true);
    expect(isPdfFile({ name: "a", type: "application/pdf" })).toBe(true);
    expect(isPdfFile({ name: "a.png", type: "image/png" })).toBe(false);
  });
});
