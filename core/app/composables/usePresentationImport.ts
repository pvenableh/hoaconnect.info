/**
 * PDF import for a presentation (docs/spec-meeting-presentations.md, "PDF
 * import"): render each page in the browser with pdf.js, long edge 1920 px,
 * JPEG at 0.85, and send it as one slide through the slide upload route. The
 * run itself (refusals, order, cancel, retry) is core/shared/presentations/import.ts.
 *
 * Done in the browser because a function body is capped at 4.5 MB and the
 * server has no canvas; one page per request stays well under it. pdf.js is
 * loaded the way useGoverningPageRender.ts loads it, only when an import runs.
 */
import { MAX_SLIDE_IMAGE_BYTES } from "#core/shared/presentations/slides";
import { IMPORT_JPEG_QUALITY, IMPORT_PAGE_LONG_EDGE, createPresentationImport, type ImportState, type OpenedPdf } from "#core/shared/presentations/import";

/** Where the pdf.js decoders are served from (`public/pdfjs/wasm/`); the trailing slash matters. */
const PDFJS_WASM_URL = "/pdfjs/wasm/";

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not make the page image"))), "image/jpeg", quality));

/** JPEG at 0.85; only a page that would pass the 4 MB part limit is sent at a lower quality. */
async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of [IMPORT_JPEG_QUALITY, 0.7, 0.5]) {
    const blob = await toJpeg(canvas, quality);
    if (blob.size <= MAX_SLIDE_IMAGE_BYTES) return blob;
  }
  throw new Error("This page is too large to store as an image.");
}

/**
 * Open a PDF with pdf.js; each page renders to a JPEG whose long edge is
 * `longEdge` (a slide's 1920 by default). Also used by the spaces map editor
 * (docs/spec-spaces.md, "Maps": one page of a plan, long edge 2400).
 */
export async function openPdf(file: File, longEdge: number = IMPORT_PAGE_LONG_EDGE): Promise<OpenedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // A protected file rejects here with a PasswordException; the run refuses it.
  const pdf = await pdfjs.getDocument({ data: bytes, wasmUrl: PDFJS_WASM_URL }).promise;
  return {
    pageCount: pdf.numPages,
    render: async (pageNumber) => {
      const page = await pdf.getPage(pageNumber);
      try {
        const natural = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: longEdge / Math.max(natural.width, natural.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const context = canvas.getContext("2d")!;
        // A page with transparency would otherwise come out black as a JPEG.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        // "print" draws without waiting on animation frames, which a browser
        // withholds from a tab in the background: the import must not stall there.
        await page.render({ canvasContext: context, viewport, canvas, intent: "print" } as any).promise;
        const content = await page.getTextContent();
        const text = (content.items as Array<{ str?: string; hasEOL?: boolean }>).map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : " ")).join("");
        const image = await encode(canvas);
        canvas.width = canvas.height = 0;
        return { image, text };
      } finally {
        page.cleanup();
      }
    },
    close: () => void pdf.loadingTask.destroy(),
  };
}

export function usePresentationImport(orgId: Ref<string | null>) {
  const state = ref<ImportState | null>(null);
  const run = createPresentationImport({
    setState: (next) => (state.value = next),
    orgId: () => orgId.value,
    request: (path, init) => $fetch(path, init as any),
    open: openPdf,
  });
  onBeforeUnmount(() => {
    run.cancel();
    run.close();
  });
  const running = computed(() => state.value?.status === "running");
  return { state, running, ...run };
}
