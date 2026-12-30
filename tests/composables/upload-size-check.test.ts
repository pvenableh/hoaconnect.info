// @vitest-environment happy-dom
/**
 * The two shared upload functions (useOrgStorage().upload for the Files
 * manager, useDirectusFiles().upload for documents and forms) refuse a file
 * over 4 MB in the browser, before any request. The host refuses a body over
 * 4.5 MB before the route runs, so the route's own message could never reach
 * the person; this one does. The Files upload first redraws a large photo
 * smaller (fitForUpload) and refuses it only when it still doesn't fit; so
 * does the general upload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { FILE_TOO_BIG, PHOTO_TOO_BIG } from "#core/app/utils/photo-upload";

const MB = 1024 * 1024;
const fetchMock = vi.fn(async () => ({ id: "f1" }));
const useFetchMock = vi.fn(async () => ({ data: ref({ id: "f1" }), error: ref(null) }));

vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useFetch", useFetchMock);
vi.stubGlobal("useState", (_key: string, init?: () => unknown) => ref(init ? init() : null));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusUrl: "https://directus.test" } }));
vi.stubGlobal("useUserSession", () => ({ loggedIn: ref(true) }));

const { useDirectusFiles } = await import("#core/app/composables/useDirectusFiles");
vi.stubGlobal("useDirectusFiles", useDirectusFiles);
const { useOrgStorage } = await import("#core/app/composables/useOrgStorage");

function fakeFile(name: string, type: string, bytes: number): File {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
}

/** The size of each JPEG the (mocked) canvas makes, by try. */
let blobSizes: number[];
let bitmapReadable: boolean;

beforeEach(() => {
  fetchMock.mockClear();
  useFetchMock.mockClear();
  blobSizes = [];
  bitmapReadable = true;
  vi.stubGlobal("createImageBitmap", vi.fn(async () => {
    if (!bitmapReadable) throw new Error("unreadable");
    return { width: 4032, height: 3024, close: vi.fn() };
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (() => ({ fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() })) as any,
  );
  let tries = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb: BlobCallback) => {
    const blob = new Blob(["x"], { type: "image/jpeg" });
    Object.defineProperty(blob, "size", { value: blobSizes[tries++] ?? 1 * MB });
    cb(blob);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The file the general upload sent. */
const sentGeneralFile = () => ((useFetchMock.mock.calls[0] as any)[1].body as FormData).get("file") as File;

/** The file a Files upload sent. */
const sentFile = () => ((fetchMock.mock.calls[0] as any)[1].body as FormData).get("file") as File;

describe("useOrgStorage().upload", () => {
  it("refuses a file over 4 MB without sending it", async () => {
    await expect(useOrgStorage().upload(fakeFile("minutes.pdf", "application/pdf", 6 * MB))).rejects.toThrow(FILE_TOO_BIG);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redraws a photo over 4 MB smaller and sends that", async () => {
    blobSizes = [2 * MB];
    await useOrgStorage().upload(fakeFile("pool.heic", "image/heic", 9 * MB), { title: "pool.heic" });
    const sent = sentFile();
    expect(sent.name).toBe("pool.jpg");
    expect(sent.type).toBe("image/jpeg");
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledTimes(1);
  });

  it("refuses a large photo it can't read or can't get under 4 MB", async () => {
    bitmapReadable = false;
    vi.stubGlobal("Image", undefined);
    await expect(useOrgStorage().upload(fakeFile("pool.jpg", "image/jpeg", 6 * MB))).rejects.toThrow(PHOTO_TOO_BIG);
    vi.stubGlobal("Image", window.Image);
    bitmapReadable = true;
    blobSizes = [9 * MB, 9 * MB, 9 * MB, 9 * MB];
    await expect(useOrgStorage().upload(fakeFile("pool.jpg", "image/jpeg", 30 * MB))).rejects.toThrow(PHOTO_TOO_BIG);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a small photo as it is", async () => {
    const small = fakeFile("pool.jpg", "image/jpeg", 3 * MB);
    await useOrgStorage().upload(small);
    expect(sentFile().name).toBe("pool.jpg");
    expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
  });

  it("sends a file at 4 MB", async () => {
    await useOrgStorage().upload(fakeFile("minutes.pdf", "application/pdf", 4 * MB));
    expect(fetchMock).toHaveBeenCalledWith("/api/org/storage/upload", expect.objectContaining({ method: "POST" }));
  });
});

describe("useDirectusFiles().upload", () => {
  it("refuses a file over 4 MB without sending it", async () => {
    await expect(useDirectusFiles().upload(fakeFile("budget.pdf", "application/pdf", 5 * MB))).rejects.toThrow(FILE_TOO_BIG);
    expect(useFetchMock).not.toHaveBeenCalled();
  });

  it("redraws a photo over 4 MB smaller and sends that", async () => {
    blobSizes = [2 * MB];
    await useDirectusFiles().upload(fakeFile("lobby.heic", "image/heic", 9 * MB));
    expect(sentGeneralFile().name).toBe("lobby.jpg");
    expect(sentGeneralFile().type).toBe("image/jpeg");
  });

  it("refuses a large photo it can't get under 4 MB", async () => {
    blobSizes = [9 * MB, 9 * MB, 9 * MB, 9 * MB];
    await expect(useDirectusFiles().upload(fakeFile("lobby.jpg", "image/jpeg", 30 * MB))).rejects.toThrow(PHOTO_TOO_BIG);
    expect(useFetchMock).not.toHaveBeenCalled();
  });

  it("sends a small file", async () => {
    await useDirectusFiles().upload(fakeFile("budget.pdf", "application/pdf", 1 * MB));
    expect(useFetchMock).toHaveBeenCalledWith("/api/directus/files/upload", expect.objectContaining({ method: "POST" }));
  });
});
