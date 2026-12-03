/**
 * What a public route may say about a failure it caught: its own h3 errors and
 * Directus errors a person can act on keep their text; a Directus 500 (which
 * carries SQL), a refused query or an internal error answers the fallback.
 */

import { describe, it, expect } from "vitest";
import { publicErrorMessage } from "#core/server/utils/public-error-message";

/** What @directus/sdk 27 throws (an Error named RequestError). */
const directusError = (code: string, message: string) =>
  Object.assign(new Error(message), { name: "RequestError", errors: [{ message, extensions: { code } }], response: { status: 400 } });

describe("publicErrorMessage", () => {
  it("keeps an h3 error's own message", () => {
    const h3 = Object.assign(new Error("No HOA found for this slug"), { statusCode: 404 });
    expect(publicErrorMessage(h3, "Failed")).toBe("No HOA found for this slug");
  });

  it.each([
    ["INVALID_CREDENTIALS", "Invalid user credentials."],
    ["INVALID_PAYLOAD", 'Invalid payload. "email" must be a string.'],
    ["INVALID_TOKEN", "Invalid token."],
    ["TOKEN_EXPIRED", "Token expired."],
    ["FAILED_VALIDATION", 'Validation failed for field "password".'],
  ])("keeps a Directus %s message", (code, message) => {
    expect(publicErrorMessage(directusError(code, message), "Failed")).toBe(message);
  });

  it.each([
    ["INTERNAL_SERVER_ERROR", 'select "hoa_board_members"."id" from "hoa_board_members" - invalid input syntax for type uuid'],
    ["INVALID_QUERY", 'Invalid query. The filter value for "_eq" has to be a string, number, or boolean.'],
    ["FORBIDDEN", "You don't have permission to access this."],
    ["SERVICE_UNAVAILABLE", "Under pressure"],
  ])("answers the fallback for a Directus %s", (code, message) => {
    expect(publicErrorMessage(directusError(code, message), "Failed to fetch HOA")).toBe("Failed to fetch HOA");
  });

  it("answers the fallback for an internal error or a thrown non-error", () => {
    expect(publicErrorMessage(new TypeError("Cannot read properties of undefined (reading 'id')"), "Failed")).toBe("Failed");
    expect(publicErrorMessage("boom", "Failed")).toBe("Failed");
    expect(publicErrorMessage(undefined, "Failed")).toBe("Failed");
  });

  it("answers the fallback for an h3 error with no message", () => {
    expect(publicErrorMessage({ statusCode: 500 }, "Failed")).toBe("Failed");
  });
});
