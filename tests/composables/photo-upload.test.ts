// fitPhoto (core/app/utils/photo-upload.ts): a phone photo over the upload cap
// is redrawn smaller; everything else comes back as it was. The canvas and
// createImageBitmap are mocked: happy-dom has neither.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_TOO_BIG, PHOTO_TOO_BIG, fitForUpload, fitPhoto, isPhoto, needsFit, PHOTO_UPLOAD_MAX_BYTES, uploadSizeError } from "#core/app/utils/photo-upload";

const MB = 1024 * 1024;

/** A File whose `size` reads as `bytes` without allocating it. */
function fakeFile(name: string, type: string, bytes: number): File {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
}

let bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> };
let createImageBitmapMock: ReturnType<typeof vi.fn>;
/** The size of each JPEG the canvas makes, by try. */
let blobSizes: number[];
let drawn: Array<{ width: number; height: number; quality: number; type: string }>;
/** The alpha of every pixel the canvas reads back (255: opaque). */
let alphas: number[];

beforeEach(() => {
  bitmap = { width: 4032, height: 3024, close: vi.fn() };
  createImageBitmapMock = vi.fn(async () => bitmap);
  vi.stubGlobal("createImageBitmap", createImageBitmapMock);
  blobSizes = [];
  drawn = [];
  alphas = [255, 255, 255, 255];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: () => ({ data: Uint8ClampedArray.from(alphas.flatMap((a) => [0, 0, 0, a])) }),
    } as unknown as CanvasRenderingContext2D;
  } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: number) {
    drawn.push({ width: this.width, height: this.height, quality: quality ?? 1, type: type ?? "image/png" });
    const size = blobSizes[drawn.length - 1] ?? 1 * MB;
    const blob = new Blob(["x"], { type: type ?? "image/png" });
    Object.defineProperty(blob, "size", { value: size });
    cb(blob);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isPhoto / needsFit", () => {
  it("knows a photo by its type, or by its name when the type is missing", () => {
    expect(isPhoto({ type: "image/jpeg", name: "a.jpg" })).toBe(true);
    expect(isPhoto({ type: "image/heic", name: "a.heic" })).toBe(true);
    expect(isPhoto({ type: "", name: "IMG_0001.HEIC" })).toBe(true);
    expect(isPhoto({ type: "image/gif", name: "a.gif" })).toBe(false);
    expect(isPhoto({ type: "image/svg+xml", name: "a.svg" })).toBe(false);
    expect(isPhoto({ type: "application/pdf", name: "a.pdf" })).toBe(false);
  });

  it("fits a photo over the cap, or of a type the route doesn't take", () => {
    expect(needsFit(fakeFile("a.jpg", "image/jpeg", 3 * MB))).toBe(false);
    expect(needsFit(fakeFile("a.jpg", "image/jpeg", 5 * MB))).toBe(true);
    expect(needsFit(fakeFile("a.heic", "image/heic", 1 * MB), { types: ["image/jpeg"] })).toBe(true);
    expect(needsFit(fakeFile("a.pdf", "application/pdf", 9 * MB))).toBe(false);
  });
});

describe("fitPhoto", () => {
  it("leaves a photo under the cap alone", async () => {
    const f = fakeFile("receipt.jpg", "image/jpeg", 2 * MB);
    const out = await fitPhoto(f);
    expect(out).toEqual({ file: f, status: "as-is" });
    expect(createImageBitmapMock).not.toHaveBeenCalled();
  });

  it("passes a file that isn't a photo through, whatever its size", async () => {
    const f = fakeFile("minutes.pdf", "application/pdf", 9 * MB);
    const out = await fitPhoto(f);
    expect(out).toEqual({ file: f, status: "as-is" });
    expect(createImageBitmapMock).not.toHaveBeenCalled();
  });

  it("redraws a large photo as a JPEG at most 2560 px long, with EXIF orientation applied", async () => {
    blobSizes = [3 * MB];
    const out = await fitPhoto(fakeFile("IMG_0042.jpg", "image/jpeg", 7 * MB));
    expect(out.status).toBe("resized");
    expect(out.file.name).toBe("IMG_0042.jpg");
    expect(out.file.type).toBe("image/jpeg");
    expect(out.file.size).toBeLessThanOrEqual(PHOTO_UPLOAD_MAX_BYTES);
    expect(createImageBitmapMock).toHaveBeenCalledWith(expect.any(File), { imageOrientation: "from-image" });
    expect(drawn[0]).toMatchObject({ width: 2560, height: 1920 });
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("tries smaller until it fits", async () => {
    blobSizes = [5 * MB, 4.5 * MB, 3.9 * MB];
    const out = await fitPhoto(fakeFile("a.png", "image/png", 12 * MB));
    expect(out.status).toBe("resized");
    expect(out.file.name).toBe("a.jpg");
    expect(drawn.map((d) => Math.max(d.width, d.height))).toEqual([2560, 2048, 1600]);
  });

  it("gives the photo back as failed when it still can't get under the cap", async () => {
    blobSizes = [9 * MB, 8 * MB, 7 * MB, 6 * MB];
    const f = fakeFile("huge.jpg", "image/jpeg", 20 * MB);
    const out = await fitPhoto(f);
    expect(out).toEqual({ file: f, status: "failed" });
    expect(drawn).toHaveLength(4);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("gives the photo back as failed when the browser can't decode it", async () => {
    createImageBitmapMock.mockRejectedValue(new Error("unsupported"));
    vi.stubGlobal("Image", undefined);
    const f = fakeFile("a.heic", "image/heic", 6 * MB);
    const out = await fitPhoto(f);
    expect(out).toEqual({ file: f, status: "failed" });
    expect(drawn).toHaveLength(0);
  });

  it("honours a smaller cap and converts a type the route doesn't take", async () => {
    blobSizes = [800 * 1024];
    const out = await fitPhoto(fakeFile("a.heic", "image/heic", 900 * 1024), { maxBytes: 1 * MB, types: ["image/jpeg", "image/png"] });
    expect(out.status).toBe("resized");
    expect(out.file.type).toBe("image/jpeg");
  });

  it("stops at minEdge rather than draw a logo smaller", async () => {
    blobSizes = [5 * MB, 4.5 * MB, 4.2 * MB, 3 * MB];
    const f = fakeFile("logo.png", "image/png", 6 * MB);
    const out = await fitPhoto(f, { minEdge: 2048 });
    expect(out).toEqual({ file: f, status: "failed" });
    expect(drawn.map((d) => Math.max(d.width, d.height))).toEqual([2560, 2048]);
  });
});

describe("fitForUpload", () => {
  it("sends a small file as it is, and refuses a large non-photo with the file message", async () => {
    const small = fakeFile("a.pdf", "application/pdf", 1 * MB);
    expect(await fitForUpload(small)).toEqual({ file: small });
    expect(await fitForUpload(fakeFile("b.pdf", "application/pdf", 5 * MB))).toEqual({ error: FILE_TOO_BIG });
    expect(createImageBitmapMock).not.toHaveBeenCalled();
  });

  it("redraws a large photo, flagging preparing while it runs; refuses one that can't fit", async () => {
    const preparing = { value: false };
    let seen = false;
    blobSizes = [3 * MB];
    createImageBitmapMock.mockImplementationOnce(async () => ((seen = preparing.value), bitmap));
    const big = fakeFile("a.jpg", "image/jpeg", 8 * MB);
    const out = await fitForUpload(big, { preparing });
    expect(seen).toBe(true);
    expect(preparing.value).toBe(false);
    expect(out.file).toBeInstanceOf(File);
    expect(out.file).not.toBe(big);
    expect(drawn).toHaveLength(1);

    drawn = [];
    blobSizes = [9 * MB, 9 * MB, 9 * MB, 9 * MB];
    expect(await fitForUpload(fakeFile("b.jpg", "image/jpeg", 30 * MB))).toEqual({ error: PHOTO_TOO_BIG });
  });
});

describe("uploadSizeError", () => {
  it("passes a file at the cap and refuses one over it, with the photo or file message", () => {
    expect(uploadSizeError(fakeFile("a.pdf", "application/pdf", PHOTO_UPLOAD_MAX_BYTES))).toBeNull();
    expect(uploadSizeError(fakeFile("a.pdf", "application/pdf", PHOTO_UPLOAD_MAX_BYTES + 1))).toBe(FILE_TOO_BIG);
    expect(uploadSizeError(fakeFile("a.jpg", "image/jpeg", 6 * MB))).toBe(PHOTO_TOO_BIG);
    expect(uploadSizeError(fakeFile("scan.heic", "", 6 * MB))).toBe(PHOTO_TOO_BIG);
  });

  it("takes a different cap", () => {
    expect(uploadSizeError(fakeFile("a.pdf", "application/pdf", 2 * MB), 1 * MB)).toBe(FILE_TOO_BIG);
  });
});

describe("fitPhoto keeps a see-through PNG a PNG", () => {
  it("redraws a large PNG with clear pixels as a PNG", async () => {
    alphas = [255, 0, 255, 128];
    const out = await fitPhoto(fakeFile("logo.png", "image/png", 9 * MB));
    expect(out.status).toBe("resized");
    expect(out.file.name).toBe("logo.png");
    expect(out.file.type).toBe("image/png");
    expect(drawn.every((d) => d.type === "image/png")).toBe(true);
  });

  it("steps a PNG down by size only, and refuses one that never fits", async () => {
    alphas = [0];
    blobSizes = [9 * MB, 9 * MB, 3 * MB];
    const out = await fitPhoto(fakeFile("logo.png", "image/png", 9 * MB));
    expect(out.file.type).toBe("image/png");
    expect(drawn.map((d) => Math.max(d.width, d.height))).toEqual([2560, 2048, 1600]);

    drawn = [];
    blobSizes = [9 * MB, 9 * MB, 9 * MB, 9 * MB];
    expect(await fitForUpload(fakeFile("logo.png", "image/png", 30 * MB))).toEqual({ error: PHOTO_TOO_BIG });
  });

  it("makes a PNG with no clear pixels a JPEG, as before", async () => {
    const out = await fitPhoto(fakeFile("scan.png", "image/png", 9 * MB));
    expect(out.file.name).toBe("scan.jpg");
    expect(out.file.type).toBe("image/jpeg");
  });

  it("makes a see-through PNG a JPEG when the route doesn't take PNGs", async () => {
    alphas = [0];
    const out = await fitPhoto(fakeFile("logo.png", "image/png", 9 * MB), { types: ["image/jpeg"] });
    expect(out.file.type).toBe("image/jpeg");
  });

  it("leaves a see-through JPEG-bound type alone: only PNGs are kept", async () => {
    alphas = [0];
    const out = await fitPhoto(fakeFile("pool.heic", "image/heic", 9 * MB));
    expect(out.file.type).toBe("image/jpeg");
  });
});

describe("fitPhoto keeps a see-through WebP a WebP, except for email", () => {
  it("redraws a large WebP with clear pixels as a WebP, stepping quality down too", async () => {
    alphas = [255, 0];
    blobSizes = [9 * MB, 3 * MB];
    const out = await fitPhoto(fakeFile("logo.webp", "image/webp", 9 * MB));
    expect(out.file.name).toBe("logo.webp");
    expect(out.file.type).toBe("image/webp");
    expect(drawn.map((d) => [d.type, d.quality])).toEqual([["image/webp", 0.85], ["image/webp", 0.8]]);
  });

  it("makes a see-through WebP a PNG when it may be emailed, or when the route doesn't take WebP", async () => {
    alphas = [0];
    expect((await fitPhoto(fakeFile("logo.webp", "image/webp", 9 * MB), { emailSafe: true })).file.type).toBe("image/png");
    expect((await fitPhoto(fakeFile("logo.webp", "image/webp", 9 * MB), { types: ["image/jpeg", "image/png"] })).file.name).toBe("logo.png");
  });

  it("makes a WebP with no clear pixels a JPEG, as before", async () => {
    const out = await fitPhoto(fakeFile("pool.webp", "image/webp", 9 * MB));
    expect(out.file.type).toBe("image/jpeg");
  });

  it("redraws even a small WebP for an email-bound route that leaves WebP out", async () => {
    alphas = [0];
    const out = await fitForUpload(fakeFile("logo.webp", "image/webp", 1 * MB), { types: ["image/jpeg", "image/png", "image/gif"], emailSafe: true });
    expect(out.file?.type).toBe("image/png");
  });

  it("emailSafe leaves a small WebP alone when the route takes WebP (the Files route re-encodes it)", async () => {
    const small = fakeFile("pool.webp", "image/webp", 1 * MB);
    expect((await fitForUpload(small, { emailSafe: true })).file).toBe(small);
    expect(drawn).toHaveLength(0);
  });
});
