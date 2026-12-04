/**
 * scripts/lib/meeting-audience-perms.ts: the HOA Member policy reads no
 * meeting rows and no comments on a meeting (docs/spec-meeting-audience.md).
 */
import { describe, expect, it } from "vitest";
import { ADMIN_MEMBERSHIP, INQUIRIES_MEMBERSHIP, MANAGER_MEMBERSHIP } from "../../scripts/lib/admin-scope-perms";
import { andNotAMeeting, andNotARoutedThread, isRemovedMemberMeetingRule, narrowCommentRule, narrowMemberCommentRule, NOT_A_DECISION, NOT_A_MEETING, NOT_AN_IDEA } from "../../scripts/lib/meeting-audience-perms";
import { baseOf, branchKind, guard, planSharedValidations } from "../../scripts/lib/shared-write-validations";

const ORG = { organization: { _in: "$CURRENT_USER.hoa_members.organization" } };
const ADMIN_ORG = { organization: { _in: ADMIN_MEMBERSHIP } };

describe("the meeting rows", () => {
  it("removes the member's rules on the meeting, its attendees and its attachment links, and nothing else", () => {
    for (const c of ["hoa_meetings", "hoa_meeting_attendees", "hoa_meetings_files"]) expect(isRemovedMemberMeetingRule(c)).toBe(true);
    for (const c of ["hoa_meeting_rsvps", "hoa_meetings_presentations", "hoa_comments", "hoa_polls"]) expect(isRemovedMemberMeetingRule(c)).toBe(false);
  });
});

describe("andNotAMeeting", () => {
  it("adds the clause to an _and, wraps anything else, and stands alone on an empty filter", () => {
    expect(andNotAMeeting({ _and: [ORG] })).toEqual({ _and: [ORG, NOT_A_MEETING] });
    expect(andNotAMeeting(ORG)).toEqual({ _and: [ORG, NOT_A_MEETING] });
    expect(andNotAMeeting({})).toEqual(NOT_A_MEETING);
    expect(andNotAMeeting(null)).toEqual(NOT_A_MEETING);
  });

  it("is idempotent", () => {
    const once = andNotAMeeting({ _and: [ORG] });
    expect(andNotAMeeting(once)).toBe(once);
  });
});

describe("narrowMemberCommentRule", () => {
  const read = { action: "read", permissions: { _and: [ORG, { is_internal: { _eq: false } }] }, validation: null };
  const create = { action: "create", permissions: {}, validation: { _and: [ORG, { is_internal: { _eq: false } }] } };

  it("narrows the read's item filter and the create's validation", () => {
    expect(narrowMemberCommentRule(read)).toEqual({ permissions: { _and: [ORG, { is_internal: { _eq: false } }, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
    expect(narrowMemberCommentRule(create)).toEqual({ validation: { _and: [ORG, { is_internal: { _eq: false } }, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
  });

  it("leaves a narrowed rule, an update and a delete alone", () => {
    expect(narrowMemberCommentRule({ ...read, permissions: narrowMemberCommentRule(read)!.permissions })).toBeNull();
    expect(narrowMemberCommentRule({ ...create, validation: narrowMemberCommentRule(create)!.validation })).toBeNull();
    expect(narrowMemberCommentRule({ action: "update", permissions: ORG, validation: ORG })).toBeNull();
    expect(narrowMemberCommentRule({ action: "delete", permissions: ORG, validation: null })).toBeNull();
  });

  it("in a combined create validation narrows only the member's branch, and the shared-write pass keeps it", () => {
    const member = create.validation;
    const combined = { _or: [member, guard(ADMIN_ORG)] };
    const out = narrowMemberCommentRule({ ...create, validation: combined })!.validation as any;
    expect(out._or[0]).toEqual({ _and: [...member._and, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] });
    expect(out._or[1]).toEqual(guard(ADMIN_ORG));
    expect(baseOf(out, "admin")).toEqual(ADMIN_ORG);

    // alignSharedWrites then brings the admin policy's rule to the same value.
    const plan = planSharedValidations([
      { id: 1, kind: "member", collection: "hoa_comments", action: "create", validation: out },
      { id: 2, kind: "admin", collection: "hoa_comments", action: "create", validation: combined },
    ]);
    expect(plan.changes).toEqual([{ id: 2, kind: "admin", collection: "hoa_comments", action: "create", validation: out }]);
  });
});

describe("the Property Manager's comment rules (narrowCommentRule, manager)", () => {
  const INQUIRIES = { organization: { _in: INQUIRIES_MEMBERSHIP } };
  const MANAGER = { organization: { _in: MANAGER_MEMBERSHIP } };
  const member = { _and: [ORG, { is_internal: { _eq: false } }] };

  it("narrows the scoped read, which reached every thread of an inquiries community", () => {
    const read = { action: "read", permissions: { _and: [INQUIRIES, { status: { _neq: "deleted" } }] }, validation: null };
    expect(narrowCommentRule(read, "manager")).toEqual({ permissions: { _and: [INQUIRIES, { status: { _neq: "deleted" } }, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
    expect(narrowCommentRule({ ...read, permissions: narrowCommentRule(read, "manager")!.permissions }, "manager")).toBeNull();
  });

  it("narrows a plain create validation", () => {
    expect(narrowCommentRule({ action: "create", permissions: {}, validation: MANAGER }, "manager")).toEqual({ validation: { _and: [MANAGER, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
  });

  it("in a combined create narrows only the manager's branch, which stays a guarded manager branch", () => {
    const combined = { _or: [member, guard(ADMIN_ORG), guard(MANAGER)] };
    const out = narrowCommentRule({ action: "create", permissions: {}, validation: combined }, "manager")!.validation as any;
    expect(out._or[0]).toEqual(member);
    expect(out._or[1]).toEqual(guard(ADMIN_ORG));
    expect(out._or[2]).toEqual(guard({ _and: [MANAGER, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] }));
    expect(branchKind(baseOf(out, "manager"))).toBe("manager");
    expect(narrowCommentRule({ action: "create", permissions: {}, validation: out }, "manager")).toBeNull();
  });

  it("after both passes, no branch of the shared create lets a meeting comment through, and alignSharedWrites agrees", () => {
    const combined = { _or: [member, guard(MANAGER)] };
    const asMember = narrowCommentRule({ action: "create", permissions: {}, validation: combined }, "member")!.validation;
    const both = narrowCommentRule({ action: "create", permissions: {}, validation: asMember }, "manager")!.validation as any;
    expect(both._or[0]).toEqual({ _and: [...member._and, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] });
    expect(both._or[1]).toEqual(guard({ _and: [MANAGER, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] }));
    const plan = planSharedValidations([
      { id: 1, kind: "member", collection: "hoa_comments", action: "create", validation: asMember },
      { id: 2, kind: "manager", collection: "hoa_comments", action: "create", validation: both },
    ]);
    expect(plan.changes).toEqual([{ id: 1, kind: "member", collection: "hoa_comments", action: "create", validation: both }]);
  });
});

describe("decision comments (docs/spec-decisions.md, step 6)", () => {
  const INQUIRIES = { organization: { _in: INQUIRIES_MEMBERSHIP } };
  const MANAGER = { organization: { _in: MANAGER_MEMBERSHIP } };

  it("andNotARoutedThread adds both clauses in order, and only the missing one", () => {
    expect(andNotARoutedThread({ _and: [ORG] })).toEqual({ _and: [ORG, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] });
    expect(andNotARoutedThread(null)).toEqual({ _and: [NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] });
    const live = { _and: [ORG, NOT_A_MEETING] };
    expect(andNotARoutedThread(live)).toEqual({ _and: [ORG, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] });
    const done = andNotARoutedThread(live);
    expect(andNotARoutedThread(done)).toBe(done);
  });

  it("a member rule already narrowed for meetings (live since 183c59e8) gains only the decision clause", () => {
    const read = { action: "read", permissions: { _and: [ORG, { is_internal: { _eq: false } }, NOT_A_MEETING] }, validation: null };
    expect(narrowMemberCommentRule(read)).toEqual({ permissions: { _and: [ORG, { is_internal: { _eq: false } }, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
  });

  it("the manager's live read and its branch of the shared create gain it too, and stay a manager branch", () => {
    const read = { action: "read", permissions: { _and: [INQUIRIES, { status: { _neq: "deleted" } }, NOT_A_MEETING] }, validation: null };
    expect(narrowCommentRule(read, "manager")).toEqual({ permissions: { _and: [INQUIRIES, { status: { _neq: "deleted" } }, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] } });
    const member = { _and: [ORG, { is_internal: { _eq: false } }, NOT_A_MEETING] };
    const combined = { _or: [member, guard({ _and: [MANAGER, NOT_A_MEETING] })] };
    const out = narrowCommentRule({ action: "create", permissions: {}, validation: combined }, "manager")!.validation as any;
    expect(out._or[0]).toEqual(member);
    expect(out._or[1]).toEqual(guard({ _and: [MANAGER, NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] }));
    expect(branchKind(baseOf(out, "manager"))).toBe("manager");
  });

  it("an admin rule is not this pass's to touch (an admin works decisions)", () => {
    // The member and manager passes read only their own policy's rules; an
    // admin's guarded branch inside a shared create is left as it is.
    const combined = { _or: [{ _and: [ORG] }, guard(ADMIN_ORG)] };
    const out = narrowCommentRule({ action: "create", permissions: {}, validation: combined }, "member")!.validation as any;
    expect(out._or[1]).toEqual(guard(ADMIN_ORG));
  });
});
