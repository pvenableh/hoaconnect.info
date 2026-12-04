import { describe, expect, it } from "vitest";
import { DECISION_ID_NAMESPACE, decisionOptionId, uuidV5 } from "../../core/server/utils/decision-ids";

describe("uuidV5", () => {
  it("matches the RFC test vector (DNS namespace, python.org)", () => {
    expect(uuidV5("python.org", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("886313e1-3b8a-5372-9b90-0c9aee199e5d");
  });

  it("is deterministic and version 5 in the decisions namespace", () => {
    const id = uuidV5("x");
    expect(id).toBe(uuidV5("x", DECISION_ID_NAMESPACE));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("refuses a namespace that is not a UUID", () => {
    expect(() => uuidV5("x", "nope")).toThrow();
  });
});

describe("decisionOptionId", () => {
  it("the same key on two polls gets two rows; the same poll and key one", () => {
    expect(decisionOptionId("poll-a", "o1")).not.toBe(decisionOptionId("poll-b", "o1"));
    expect(decisionOptionId("poll-a", "o1")).toBe(decisionOptionId("poll-a", "o1"));
  });

  it("is what the migration dry run reported for the live test data", () => {
    expect(decisionOptionId("10404359-f403-4add-8c95-54b0a1e3eff6", "o1")).toBe("4e9a05bc-c832-5ac7-b187-948316fa7aef");
  });
});
