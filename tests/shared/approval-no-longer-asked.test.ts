/** noLongerAsked: whose "needs your approval" notice a decision retires. */
import { describe, expect, it } from "vitest";
import { noLongerAsked } from "#core/shared/money/approval-rule";

describe("noLongerAsked", () => {
  it("still pending: the one who decided, and anyone no longer waited on", () => {
    expect(noLongerAsked("tess", { waitingOn: ["tess", "pat", "sam"] }, { state: "pending", waitingOn: ["pat", "sam"] })).toEqual(["tess"]);
    expect(noLongerAsked("tess", { waitingOn: ["tess", "pat", "sam"] }, { state: "pending", waitingOn: ["sam"] })).toEqual(["tess", "pat"]);
  });

  it("decided: everyone it waited on", () => {
    expect(noLongerAsked("tess", { waitingOn: ["tess", "pat"] }, { state: "approved", waitingOn: ["pat"] })).toEqual(["tess", "pat"]);
    expect(noLongerAsked("tess", { waitingOn: ["tess"] }, { state: "rejected", waitingOn: [] })).toEqual(["tess"]);
  });
});
