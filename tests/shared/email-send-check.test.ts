/** What the send dialog makes of the server's dry run (core/shared/email/send-check.ts). */
import { describe, expect, it } from "vitest";
import { recipientIdsFor, sendChecklist, sendingTo, type SendCheckResult } from "#core/shared/email/send-check";

const person = (id: string, held: "bounced" | "opted_out" | null = null) => ({ id, name: id, email: `${id}@x.test`, held });
const check = (over: Partial<SendCheckResult> = {}): SendCheckResult => ({
  people: [person("a"), person("b"), person("c", "bounced")],
  alreadySent: false,
  refusal: null,
  blanks: [{ tag: "{{unit}}", missing: ["b"] }],
  foreign: [],
  ...over,
});
const email = { subject: "Hi", html: "<p>x</p>", testSent: null };
const none = new Set<string>();

describe("sendChecklist", () => {
  it("counts blanks among the people still in, and drops the warning with the last one", () => {
    expect(sendChecklist(check(), none, email)[0]!.label).toBe("{{unit}} is blank for 1 of 2");
    expect(sendChecklist(check(), new Set(["b"]), email)).toEqual([]);
  });

  it("blocks when everyone is left out, when it already went, and on the server's refusal", () => {
    const ids = (c: SendCheckResult, x = none) =>
      sendChecklist(c, x, email)
        .filter((i) => i.level === "block")
        .map((i) => i.id);
    expect(ids(check(), new Set(["a", "b"]))).toEqual(["audience"]);
    expect(ids(check({ alreadySent: true, refusal: "No address." }))).toEqual(["already-sent", "refusal"]);
  });
});

it("a left-out person is not in the ids; a held one is, so the send records why", () => {
  expect(sendingTo(check(), new Set(["a"])).map((p) => p.id)).toEqual(["b"]);
  expect(recipientIdsFor(check(), new Set(["a"]))).toEqual(["b", "c"]);
});
