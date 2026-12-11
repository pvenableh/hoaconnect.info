/** A library file on unpublished documents only is not a resident's to open. */
import { describe, expect, it, vi } from "vitest";

const { isOnlyOnUnpublishedDocuments } = await import("#core/server/utils/draft-documents");

const withRows = (rows: Array<{ status: string }>) => vi.stubGlobal("getTypedDirectus", () => ({ request: async () => rows }));

describe("isOnlyOnUnpublishedDocuments", () => {
  it("is true for a draft or archived document's file", async () => {
    withRows([{ status: "draft" }, { status: "archived" }]);
    expect(await isOnlyOnUnpublishedDocuments("f")).toBe(true);
  });

  it("is false once any document carrying the file is published, or none carries it", async () => {
    withRows([{ status: "draft" }, { status: "published" }]);
    expect(await isOnlyOnUnpublishedDocuments("f")).toBe(false);
    withRows([]);
    expect(await isOnlyOnUnpublishedDocuments("f")).toBe(false);
  });
});
