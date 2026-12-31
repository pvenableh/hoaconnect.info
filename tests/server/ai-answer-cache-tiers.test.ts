// Who shares a stored Assistant answer: never a board member and a property
// manager who cannot open Past Years (docs/spec-past-books.md §11.1).
import { describe, expect, it } from "vitest";
import { viewerTiers } from "#core/server/utils/ai-routing";
import { searchViewerFrom } from "#core/shared/search/viewer";

const tiers = (over: Partial<Parameters<typeof searchViewerFrom>[0]>) => viewerTiers(searchViewerFrom({ userId: "u1", actors: ["member"], ...over }));

describe("viewerTiers", () => {
  it("keeps a manager who cannot open Past Years apart from the board, and only them", () => {
    const board = tiers({ actors: ["member", "board_member"] });
    expect(tiers({ grants: {} })).not.toBe(board);
    expect(tiers({ grants: { bookkeeper: true } })).toBe(board);
    expect(tiers({ grants: {}, modules: { managers_may_grant_past_helpers: true } })).toBe(board);
  });
});
