// @vitest-environment happy-dom
/**
 * The two shared upload functions (useOrgStorage().upload for the Files
 * manager, useDirectusFiles().upload for documents and forms) refuse a file
 * over 4 MB in the browser, before any request. The host refuses a body over
 * 4.5 MB before the route runs, so the route's own message could never reach
 * the person; this one does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => {
  fetchMock.mockClear();
  useFetchMock.mockClear();
});

describe("useOrgStorage().upload", () => {
  it("refuses a file over 4 MB without sending it", async () => {
    await expect(useOrgStorage().upload(fakeFile("minutes.pdf", "application/pdf", 6 * MB))).rejects.toThrow(FILE_TOO_BIG);
    await expect(useOrgStorage().upload(fakeFile("pool.jpg", "image/jpeg", 6 * MB))).rejects.toThrow(PHOTO_TOO_BIG);
    expect(fetchMock).not.toHaveBeenCalled();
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

  it("sends a small file", async () => {
    await useDirectusFiles().upload(fakeFile("budget.pdf", "application/pdf", 1 * MB));
    expect(useFetchMock).toHaveBeenCalledWith("/api/directus/files/upload", expect.objectContaining({ method: "POST" }));
  });
});
