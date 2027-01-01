/**
 * A file on a question about past finances opens only through the question's
 * route: the asset proxy refuses it, image or not, whoever asks, and it goes
 * out in no email.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NOT_PAST_QUESTION_FILE, RECORD_FILE_MARKS, isRecordFileMarker } from "#core/shared/records/files";

vi.mock("@directus/sdk", () => ({
  readFile: (id: string) => ({ id }),
  readFiles: (query: unknown) => ({ query }),
  readItem: () => ({}),
  readItems: () => ({}),
}));
const streamed = vi.fn(async () => "streamed");
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: streamed }));

const ID = "00000000-0000-4000-8000-000000000e01";
let type = "application/pdf";
let mark: string = RECORD_FILE_MARKS.pastQuestion;

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message ?? e.statusMessage), e));
  vi.stubGlobal("getRouterParam", () => ID);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "admin" } }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      const file = { id: ID, type, folder: "f", description: mark };
      return op.query ? [file] : file;
    },
  }));
});

describe("a question's file", () => {
  it("is refused by the asset proxy, a PDF or a photo", async () => {
    const asset = (await import("#core/server/api/directus/assets/[id].get")).default as (e: unknown) => Promise<unknown>;
    for (type of ["application/pdf", "image/jpeg"]) await expect(asset({})).rejects.toMatchObject({ statusCode: 403 });
    expect(streamed).not.toHaveBeenCalled();
  });

  it("may not go out in an email", async () => {
    const { filesOutsideOrg } = await import("#core/server/utils/org-files");
    expect(await filesOutsideOrg("org-1", [ID])).toEqual([ID]);
  });

  it("is refused the same way on a past payment and on a vendor", async () => {
    const asset = (await import("#core/server/api/directus/assets/[id].get")).default as (e: unknown) => Promise<unknown>;
    const { filesOutsideOrg } = await import("#core/server/utils/org-files");
    for (mark of [RECORD_FILE_MARKS.transaction, RECORD_FILE_MARKS.vendor]) {
      for (type of ["application/pdf", "image/jpeg"]) await expect(asset({})).rejects.toMatchObject({ statusCode: 403 });
      expect(await filesOutsideOrg("org-1", [ID])).toEqual([ID]);
    }
    mark = RECORD_FILE_MARKS.pastQuestion;
  });

  it("is a record file, and every file list leaves it out", () => {
    expect(isRecordFileMarker(RECORD_FILE_MARKS.pastQuestion)).toBe(true);
    expect(NOT_PAST_QUESTION_FILE._or).toContainEqual({ description: { _neq: "record-past-question" } });
  });
});
