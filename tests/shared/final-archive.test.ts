import { describe, expect, it, vi } from "vitest";
import { scrub } from "../../scripts/migrate-1033/final-archive";

// The real library exits the process when the Directus env is not set.
vi.mock("../../scripts/lib/migrate-1033", () => ({ HttpError: class extends Error {}, SOURCE_URL: "", src: vi.fn() }));

const secrets = { password: "p", token: "t", tfa_secret: "s", auth_data: { a: 1 }, external_identifier: "e" };
const kept = { id: "u1", email: "resident@example.test", role: null, tags: ["a"] };

describe("final archive secret stripping", () => {
  it("removes every secret user field and keeps the rest", () => {
    expect(scrub([{ ...kept, ...secrets }])).toEqual([kept]);
  });

  it("removes them from nested rows, as in revisions", () => {
    expect(scrub({ id: 1, data: { ...kept, ...secrets }, delta: [secrets] })).toEqual({ id: 1, data: kept, delta: [{}] });
  });
});
