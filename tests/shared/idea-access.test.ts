import { describe, expect, it } from "vitest";
import {
  canCommentOnIdea,
  canDeleteIdea,
  decideDeleteIdea,
  hadLedgerOutcome,
  canEditIdeaImages,
  canLinkProject,
  canReportIdea,
  canRunIdeas,
  canSeeIdea,
  canSeeIdeas,
  canStartProject,
  canSubmitIdea,
  canSupportIdea,
  decideSupport,
  decideWithdrawSupport,
  editableIdeaFields,
  ideaAuthorLabel,
  ideaAuthorShown,
  ideaViewerOf,
  redactIdeaAuthor,
  seesSupporters,
  type IdeaActivity,
  type IdeaViewer,
} from "#core/shared/ideas/access";
import { emptyRoleContext, type RoleContext } from "#core/shared/roles/role-context";
import { ANONYMOUS_AUTHOR_LABEL, IDEA_STATUSES, type IdeaRow } from "#core/shared/ideas/records";

const AUTHOR_ID = "user-author";

function ctx(over: Partial<RoleContext> & { feedback?: boolean } = {}): RoleContext {
  const base = emptyRoleContext("org");
  const { feedback, ...rest } = over;
  return {
    ...base,
    membershipId: "member-x",
    active: true,
    residency: "owner",
    ...rest,
    hats: { ...base.hats, ...(rest.hats ?? {}) },
    areas: feedback ? { ...base.areas, feedback: { canWork: true, isNotified: false } } : base.areas,
  };
}

const v = (c: RoleContext, userId = "user-x"): IdeaViewer => ideaViewerOf(c, userId);

// Every hat and residency the spec names.
const OWNER = v(ctx());
const TENANT = v(ctx({ residency: "tenant" }));
const BOARD_NO_RESIDENCY = v(ctx({ residency: "none", hats: { board: true, manager: false, admin: false } }));
const MANAGER_NO_GRANT = v(ctx({ residency: "none", hats: { board: false, manager: true, admin: false } }));
const MANAGER_FEEDBACK = v(ctx({ residency: "none", hats: { board: false, manager: true, admin: false }, feedback: true }));
const HELPER_FEEDBACK = v(ctx({ residency: "tenant", feedback: true }));
const ADMIN = v(ctx({ hats: { board: false, manager: false, admin: true } }));
const PENDING = v(ctx({ active: false }));
const INACTIVE_TENANT = v(ctx({ active: false, residency: "tenant" }));
const PENDING_ADMIN = v(ctx({ active: false, residency: "none", hats: { board: false, manager: false, admin: true } }));
const AUTHOR = v(ctx({ membershipId: "member-author" }), AUTHOR_ID);
const AUTHOR_INACTIVE = v(ctx({ active: false, membershipId: "member-author" }), AUTHOR_ID);

const idea = (over: Partial<IdeaRow & { user_updated: unknown; title: string }> = {}): IdeaRow & { user_updated?: unknown; title?: string } => ({
  status: "submitted",
  is_hidden: false,
  is_anonymous: false,
  user_created: AUTHOR_ID,
  ...over,
});

const QUIET: IdeaActivity = { supportCount: 0, othersComments: 0 };

describe("the viewer", () => {
  it("runs: admin, board seat, the feedback area (manager grant or helper); nobody else", () => {
    for (const r of [ADMIN, BOARD_NO_RESIDENCY, MANAGER_FEEDBACK, HELPER_FEEDBACK]) expect(canRunIdeas(r)).toBe(true);
    for (const r of [OWNER, TENANT, MANAGER_NO_GRANT, PENDING]) expect(canRunIdeas(r)).toBe(false);
  });

  it("carries the account and the membership", () => {
    expect(ideaViewerOf(ctx({ membershipId: "m1" }), "u1")).toEqual({ runs: false, active: true, userId: "u1", memberId: "m1" });
    expect(ideaViewerOf(ctx(), "").userId).toBeNull();
  });

  it("supporter names are the runners' alone", () => {
    expect(seesSupporters(BOARD_NO_RESIDENCY)).toBe(true);
    expect(seesSupporters(HELPER_FEEDBACK)).toBe(true);
    expect(seesSupporters(OWNER)).toBe(false);
    expect(seesSupporters(TENANT)).toBe(false);
  });
});

describe("see", () => {
  it("an active member sees every idea that is not hidden, in any status", () => {
    for (const status of IDEA_STATUSES) {
      expect(canSeeIdea(idea({ status }), OWNER)).toBe(true);
      expect(canSeeIdea(idea({ status }), TENANT)).toBe(true);
    }
  });

  it("a pending or inactive membership sees nothing; one that runs still does", () => {
    expect(canSeeIdeas(PENDING)).toBe(false);
    expect(canSeeIdeas(INACTIVE_TENANT)).toBe(false);
    expect(canSeeIdea(idea(), PENDING)).toBe(false);
    expect(canSeeIdea(idea(), AUTHOR_INACTIVE)).toBe(false);
    expect(canSeeIdeas(PENDING_ADMIN)).toBe(true);
  });

  it("a hidden idea: its author and whoever runs ideas, nobody else", () => {
    const hidden = idea({ is_hidden: true });
    expect(canSeeIdea(hidden, AUTHOR)).toBe(true);
    expect(canSeeIdea(hidden, MANAGER_FEEDBACK)).toBe(true);
    expect(canSeeIdea(hidden, OWNER)).toBe(false);
    expect(canSeeIdea(hidden, MANAGER_NO_GRANT)).toBe(false);
  });

  it("an idea with no author is nobody's own", () => {
    expect(canSeeIdea(idea({ is_hidden: true, user_created: null }), v(ctx(), "user-x"))).toBe(false);
    expect(canSeeIdea(idea({ is_hidden: true, user_created: null }), ideaViewerOf(ctx(), null))).toBe(false);
  });
});

describe("submit and comment", () => {
  it("every active member submits: owners, tenants, a board seat or manager with no residency", () => {
    for (const r of [OWNER, TENANT, BOARD_NO_RESIDENCY, MANAGER_NO_GRANT, MANAGER_FEEDBACK, HELPER_FEEDBACK, ADMIN]) {
      expect(canSubmitIdea(r)).toBe(true);
    }
  });

  it("a pending or inactive membership does not, even an admin's", () => {
    for (const r of [PENDING, INACTIVE_TENANT, PENDING_ADMIN]) expect(canSubmitIdea(r)).toBe(false);
  });

  it("comments follow see, for active members", () => {
    expect(canCommentOnIdea(idea(), TENANT)).toBe(true);
    expect(canCommentOnIdea(idea({ is_hidden: true }), TENANT)).toBe(false);
    expect(canCommentOnIdea(idea(), PENDING_ADMIN)).toBe(false);
  });
});

describe("support", () => {
  it("in submitted, under review and voting; not once decided", () => {
    for (const status of ["submitted", "under_review", "voting"] as const) expect(canSupportIdea(idea({ status }), TENANT)).toBe(true);
    for (const status of ["approved", "declined", "done"] as const) {
      expect(decideSupport(idea({ status }), TENANT, false)).toEqual({ ok: false, reason: "not_open" });
    }
  });

  it("not your own idea, not a hidden one, not when inactive", () => {
    expect(decideSupport(idea(), AUTHOR, false)).toEqual({ ok: false, reason: "own_idea" });
    expect(decideSupport(idea({ is_hidden: true }), ADMIN, false)).toEqual({ ok: false, reason: "hidden" });
    expect(decideSupport(idea(), PENDING, false)).toEqual({ ok: false, reason: "inactive" });
  });

  it("a board seat with no residency supports, as it may submit", () => {
    expect(decideSupport(idea(), BOARD_NO_RESIDENCY, false)).toEqual({ ok: true });
  });

  it("once per idea, and withdrawable while open", () => {
    expect(decideSupport(idea(), OWNER, true)).toEqual({ ok: false, reason: "already" });
    expect(decideWithdrawSupport(idea(), OWNER, true)).toEqual({ ok: true });
    expect(decideWithdrawSupport(idea(), OWNER, false)).toEqual({ ok: false, reason: "not_supported" });
    expect(decideWithdrawSupport(idea({ status: "approved" }), OWNER, true)).toEqual({ ok: false, reason: "not_open" });
  });
});

describe("the author's edit window", () => {
  it("open while submitted with no supports and no comments from anyone else", () => {
    expect(editableIdeaFields(idea(), AUTHOR, QUIET)).toEqual(["title", "body", "category", "is_anonymous"]);
    expect(canEditIdeaImages(idea(), AUTHOR, QUIET)).toBe(true);
    expect(canDeleteIdea(idea(), AUTHOR, QUIET)).toBe(true);
  });

  it("closes on the first support, another's comment, or any status change", () => {
    for (const activity of [{ supportCount: 1, othersComments: 0 }, { supportCount: 0, othersComments: 1 }]) {
      expect(editableIdeaFields(idea(), AUTHOR, activity)).toEqual([]);
      expect(canDeleteIdea(idea(), AUTHOR, activity)).toBe(false);
      expect(canEditIdeaImages(idea(), AUTHOR, activity)).toBe(false);
    }
    expect(editableIdeaFields(idea({ status: "under_review" }), AUTHOR, QUIET)).toEqual([]);
  });

  it("is the author's only, and only while active", () => {
    expect(editableIdeaFields(idea(), OWNER, QUIET)).toEqual([]);
    expect(canDeleteIdea(idea(), OWNER, QUIET)).toBe(false);
    expect(editableIdeaFields(idea(), AUTHOR_INACTIVE, QUIET)).toEqual([]);
  });

  it("whoever runs ideas sets the category at any time", () => {
    const busy = { supportCount: 9, othersComments: 3 };
    expect(editableIdeaFields(idea({ status: "approved" }), HELPER_FEEDBACK, busy)).toEqual(["category"]);
  });

  it("whoever runs ideas deletes only while submitted or under review with no ledger outcome; after that, hide", () => {
    const busy = { supportCount: 9, othersComments: 3 };
    for (const status of ["submitted", "under_review"] as const) {
      expect(decideDeleteIdea(idea({ status }), BOARD_NO_RESIDENCY, busy), status).toEqual({ ok: true });
      expect(canDeleteIdea(idea({ status }), HELPER_FEEDBACK, busy), status).toBe(true);
    }
    for (const status of ["voting", "approved", "declined", "done"] as const) {
      expect(decideDeleteIdea(idea({ status }), BOARD_NO_RESIDENCY, busy), status).toEqual({ ok: false, reason: "on_record" });
    }
    // Declined, then taken back under review: the decline is in the ledger.
    expect(decideDeleteIdea(idea({ status: "under_review" }), BOARD_NO_RESIDENCY, { ...busy, hadOutcome: true })).toEqual({ ok: false, reason: "on_record" });
    expect(decideDeleteIdea(idea({ status: "under_review" }), OWNER, QUIET)).toEqual({ ok: false, reason: "not_deletable" });
  });

  it("hadLedgerOutcome reads the history for a move to approved, declined or done", () => {
    expect(hadLedgerOutcome([{ to_status: "submitted" }, { to_status: "under_review" }, { to_status: "voting" }])).toBe(false);
    for (const to_status of ["approved", "declined", "done"]) expect(hadLedgerOutcome([{ to_status: "submitted" }, { to_status }])).toBe(true);
    expect(hadLedgerOutcome(undefined)).toBe(false);
  });

  it("the author's own window is unchanged by the runner rule", () => {
    expect(decideDeleteIdea(idea(), AUTHOR, { ...QUIET, hadOutcome: true })).toEqual({ ok: true });
  });
});

describe("report", () => {
  it("an active member, on an idea they see that is not theirs", () => {
    expect(canReportIdea(idea(), TENANT)).toBe(true);
    expect(canReportIdea(idea(), AUTHOR)).toBe(false);
    expect(canReportIdea(idea(), PENDING)).toBe(false);
    expect(canReportIdea(idea({ is_hidden: true }), OWNER)).toBe(false);
  });
});

describe("projects", () => {
  it("starting one needs running ideas AND project write, on an approved idea", () => {
    expect(canStartProject(idea({ status: "approved" }), ADMIN, true)).toBe(true);
    expect(canStartProject(idea({ status: "approved" }), HELPER_FEEDBACK, false)).toBe(false);
    expect(canStartProject(idea({ status: "under_review" }), ADMIN, true)).toBe(false);
    expect(canStartProject(idea({ status: "approved" }), OWNER, true)).toBe(false);
  });

  it("a feedback-only helper links a project someone else made", () => {
    expect(canLinkProject(idea({ status: "approved" }), HELPER_FEEDBACK)).toBe(true);
    expect(canLinkProject(idea({ status: "submitted" }), HELPER_FEEDBACK)).toBe(false);
    expect(canLinkProject(idea({ status: "approved" }), OWNER)).toBe(false);
  });
});

describe("anonymous ideas", () => {
  const anon = idea({ is_anonymous: true, user_updated: AUTHOR_ID, title: "Bike room" });

  it("never reach a member who is not the author", () => {
    for (const r of [OWNER, TENANT, MANAGER_NO_GRANT]) {
      const out = redactIdeaAuthor(anon, r);
      expect("user_created" in out).toBe(false);
      expect("user_updated" in out).toBe(false);
      expect(JSON.stringify(out)).not.toContain(AUTHOR_ID);
      expect(out.title).toBe("Bike room");
      expect(ideaAuthorShown(anon, r)).toBe("anonymous");
      expect(ideaAuthorLabel(anon, r, "Pat Lee")).toBe(ANONYMOUS_AUTHOR_LABEL);
    }
  });

  it("an expanded author is removed too", () => {
    const out = redactIdeaAuthor(idea({ is_anonymous: true, user_created: { id: AUTHOR_ID } as never }), OWNER);
    expect(JSON.stringify(out)).not.toContain(AUTHOR_ID);
  });

  it("whoever runs ideas and the author keep the name", () => {
    expect(redactIdeaAuthor(anon, BOARD_NO_RESIDENCY).user_created).toBe(AUTHOR_ID);
    expect(ideaAuthorLabel(anon, HELPER_FEEDBACK, "Pat Lee")).toBe("Pat Lee");
    expect(redactIdeaAuthor(anon, AUTHOR).user_created).toBe(AUTHOR_ID);
    expect(ideaAuthorShown(anon, AUTHOR)).toBe("self");
  });

  it("a named idea keeps its author for everyone, and the input is never changed", () => {
    const named = idea();
    expect(redactIdeaAuthor(named, TENANT).user_created).toBe(AUTHOR_ID);
    redactIdeaAuthor(anon, OWNER);
    expect(anon.user_created).toBe(AUTHOR_ID);
  });
});
