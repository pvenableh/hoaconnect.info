import { describe, expect, it } from "vitest";
import { documentStatusesFor } from "#core/shared/documents/visibility";

describe("documentStatusesFor", () => {
  it("lists only published documents for a member who doesn't help with them", () => {
    expect(documentStatusesFor([])).toEqual(["published"]);
    expect(documentStatusesFor(["projects", "feedback"])).toEqual(["published"]);
    expect(documentStatusesFor(null)).toEqual(["published"]);
  });

  it("adds drafts for a member helping with documents", () => {
    expect(documentStatusesFor(["documents"])).toEqual(["published", "draft"]);
  });

  it("never lists archived documents", () => {
    expect(documentStatusesFor(["documents"])).not.toContain("archived");
  });
});
