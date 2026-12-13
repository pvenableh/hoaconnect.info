import { describe, it, expect } from "vitest";
import {
  type Actor,
  type Capability,
  CAPABILITY_MATRIX,
  boardTitleToActor,
  hasCapability,
  capabilitiesFor,
} from "#core/shared/permissions";
import { pastBooksAccess } from "#core/shared/bank/past-access";

describe("boardTitleToActor", () => {
  it("maps each board office title to its actor", () => {
    expect(boardTitleToActor("president")).toBe("board_president");
    expect(boardTitleToActor("vice_president")).toBe("board_vp");
    expect(boardTitleToActor("treasurer")).toBe("board_treasurer");
    expect(boardTitleToActor("secretary")).toBe("board_secretary");
    expect(boardTitleToActor("director")).toBe("board_member");
  });

  it("returns null for unknown / missing titles", () => {
    expect(boardTitleToActor(null)).toBeNull();
    expect(boardTitleToActor(undefined)).toBeNull();
    expect(boardTitleToActor("emperor")).toBeNull();
  });
});

describe("hasCapability", () => {
  it("admin is a super-actor — holds every capability", () => {
    for (const cap of Object.keys(CAPABILITY_MATRIX) as Capability[]) {
      expect(hasCapability(["admin"], cap)).toBe(true);
    }
  });

  // Oversight (decided 2026-11-14): every board seat reads the books and may
  // enter money; approval is the rule's, never a capability
  // (docs/spec-money-approvals.md).
  it("every board seat reads and enters money; members and bare managers neither", () => {
    for (const seat of ["board_president", "board_vp", "board_treasurer", "board_secretary", "board_member"] as Actor[]) {
      expect(hasCapability([seat], "money:read"), seat).toBe(true);
      expect(hasCapability([seat], "money:enter"), seat).toBe(true);
    }
    for (const who of ["member", "property_manager", "team_lead"] as Actor[]) {
      expect(hasCapability([who], "money:read"), who).toBe(false);
      expect(hasCapability([who], "money:enter"), who).toBe(false);
    }
    expect(Object.keys(CAPABILITY_MATRIX)).not.toContain("money:write");
  });

  it("president and VP can approve milestones; a plain member cannot", () => {
    expect(hasCapability(["board_president"], "milestone:approve")).toBe(true);
    expect(hasCapability(["board_vp"], "milestone:approve")).toBe(true);
    expect(hasCapability(["member"], "milestone:approve")).toBe(false);
  });

  it("team lead can write projects and approve milestones", () => {
    expect(hasCapability(["team_lead"], "projects:write")).toBe(true);
    expect(hasCapability(["team_lead"], "milestone:approve")).toBe(true);
  });

  it("ORs across multiple hats — the most permissive wins", () => {
    const hats: Actor[] = ["member", "board_treasurer"];
    expect(hasCapability(hats, "money:read")).toBe(true);
    expect(hasCapability(["member"], "money:read")).toBe(false);
  });

  it("members:manage and settings:manage are admin-only", () => {
    expect(hasCapability(["board_president"], "members:manage")).toBe(false);
    expect(hasCapability(["property_manager"], "settings:manage")).toBe(false);
    expect(hasCapability(["admin"], "members:manage")).toBe(true);
  });

  it("ignores unknown actors and empty actor sets", () => {
    expect(hasCapability([], "projects:read")).toBe(false);
    expect(hasCapability(["nobody" as Actor], "projects:read")).toBe(false);
  });
});

describe("capabilitiesFor", () => {
  it("returns the full matrix for admin", () => {
    const all = Object.keys(CAPABILITY_MATRIX) as Capability[];
    expect(capabilitiesFor(["admin"]).sort()).toEqual([...all].sort());
  });

  it("unions capabilities across hats without duplicates", () => {
    const caps = capabilitiesFor(["board_treasurer", "team_lead"]);
    expect(caps).toContain("money:read");
    expect(caps).toContain("money:enter");
    expect(caps).toContain("projects:write");
    expect(caps).toContain("milestone:approve");
    expect(new Set(caps).size).toBe(caps.length);
  });

  it("a plain member gets only the broad reads", () => {
    const caps = capabilitiesFor(["member"]);
    expect(caps).toContain("projects:read");
    expect(caps).toContain("documents:read");
    expect(caps).not.toContain("money:read");
    expect(caps).not.toContain("milestone:approve");
  });
});

describe("records:keep (PB.9c): the Secretary keeps records, the Treasurer bills", () => {
  it("is the Treasurer's and the Secretary's, and an admin's", () => {
    for (const who of ["admin", "board_treasurer", "board_secretary"] as Actor[]) {
      expect(hasCapability([who], "records:keep"), who).toBe(true);
    }
    for (const who of ["board_president", "board_vp", "board_member", "property_manager", "team_lead", "member"] as Actor[]) {
      expect(hasCapability([who], "records:keep"), who).toBe(false);
    }
  });

  it("does not give the Secretary billing", () => {
    expect(CAPABILITY_MATRIX["money:bill"]).toEqual(["board_treasurer"]);
    expect(hasCapability(["board_secretary"], "money:bill")).toBe(false);
  });

  it("opens Past Years' upload to the Secretary, never a director", () => {
    const access = (actor: Actor) => pastBooksAccess({ isAdmin: false, caps: capabilitiesFor([actor]), bookkeeper: false });
    expect(access("board_secretary")).toMatchObject({ canUpload: true, canReopen: false });
    expect(access("board_member").canUpload).toBe(false);
    expect(access("board_president").canUpload).toBe(false);
  });
});

describe("capabilities that nothing enforced are gone (docs/spec-delegation.md)", () => {
  it("drops communications:send and violations:manage", () => {
    const all = Object.keys(CAPABILITY_MATRIX);
    expect(all).not.toContain("communications:send");
    expect(all).not.toContain("violations:manage");
  });
});
