import { describe, expect, it } from "vitest";
import { isAlreadySent, mayHaveSent } from "#core/shared/email/send-outcome";

describe("mayHaveSent", () => {
  it("a refusal wrote nothing", () => {
    for (const statusCode of [400, 403, 404, 409]) expect(mayHaveSent({ statusCode })).toBe(false);
  });
  it("a lost answer, a timeout or a server error may have sent", () => {
    expect(mayHaveSent(new Error("Failed to fetch"))).toBe(true);
    for (const statusCode of [408, 500, 502, 504]) expect(mayHaveSent({ statusCode })).toBe(true);
  });
  it("unless the server says nothing went out", () => {
    expect(mayHaveSent({ statusCode: 500, data: { message: "Nothing was sent." } })).toBe(false);
  });
});

describe("isAlreadySent", () => {
  it("recognises the 409 already_sent refusal, and nothing else", () => {
    expect(isAlreadySent({ statusCode: 409, data: { code: "already_sent" } })).toBe(true);
    expect(isAlreadySent({ statusCode: 409, data: { code: "send_in_progress" } })).toBe(false);
    expect(isAlreadySent({ statusCode: 400, data: { code: "already_sent" } })).toBe(false);
    expect(isAlreadySent(new Error("x"))).toBe(false);
  });
});
