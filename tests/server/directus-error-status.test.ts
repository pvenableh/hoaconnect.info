import { describe, expect, it } from "vitest";
import { directusErrorStatus } from "../../core/server/utils/directus-error-status";

describe("directusErrorStatus", () => {
  it("reads the SDK's upstream status", () => {
    expect(directusErrorStatus({ errors: [{ message: "x" }], response: { status: 401 } })).toBe(401);
    expect(directusErrorStatus({ errors: [], response: { status: 403 } })).toBe(403);
  });

  it("answers 401 for an expired or invalid token, whatever the status says", () => {
    expect(directusErrorStatus({ errors: [{ extensions: { code: "TOKEN_EXPIRED" } }] })).toBe(401);
    expect(directusErrorStatus({ errors: [{ extensions: { code: "INVALID_CREDENTIALS" } }], response: { status: 500 } })).toBe(401);
  });

  it("keeps an h3 error's own statusCode", () => {
    expect(directusErrorStatus({ statusCode: 400, message: "Operation is required" })).toBe(400);
  });

  it("falls back to 500 for anything else", () => {
    expect(directusErrorStatus(new Error("boom"))).toBe(500);
    expect(directusErrorStatus(undefined)).toBe(500);
    expect(directusErrorStatus({ response: { status: 200 } })).toBe(500);
  });
});
