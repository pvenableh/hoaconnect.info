/**
 * Profile changes on `admin/approvals` (docs/plan-ux-rollout.md W6.2):
 * the row's words (who and what changed), Approve as an instant verb whose
 * write waits out the 6 s Undo window (Undo inside it writes nothing),
 * Decline with the reason, and `Approve selected` for several at once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  changeLine,
  currentValue,
  memberName,
  proposedValue,
  type ChangeRequestRow,
} from "#core/shared/units/profile-change-summary";

const toastCalls: { msg: string; opts: any }[] = [];
const success = vi.fn();
const error = vi.fn();
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), {
    error: (...a: unknown[]) => error(...a),
    success: (...a: unknown[]) => success(...a),
    dismiss: vi.fn(),
  }),
}));

const fetchMock = vi.fn(async (..._a: unknown[]): Promise<any> => ({ success: true, status: "approved" }));
vi.stubGlobal("$fetch", fetchMock);

const { useProfileChangeDecide, leaseToast } = await import("../../core/app/composables/useProfileChangeDecide");

const ANN = { first_name: "Ann", last_name: "Lee", phone: "555-0100", mailing_address: { line1: "4 Oak Ave", city: "Salem", state: "OR", zip: "97301" } };
const address: ChangeRequestRow = {
  id: "c1",
  kind: "mailing_address",
  action: "update",
  payload: { mailing_address: { line1: "12 Elm St", city: "Salem", state: "OR", zip: "97302" } },
  member: ANN,
  date_created: "2026-12-01T00:00:00Z",
};
const phone: ChangeRequestRow = { id: "c2", kind: "contact", action: "update", payload: { phone: "555-0199" }, member: ANN };
const pet: ChangeRequestRow = { id: "c3", kind: "pet", action: "delete", payload: { name: "Rex" }, member: { first_name: "Bo" } };

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockClear();
  success.mockClear();
  error.mockClear();
  toastCalls.length = 0;
});
afterEach(() => vi.useRealTimers());

describe("the row's words", () => {
  it("says who and what changed", () => {
    expect(memberName(address)).toBe("Ann Lee");
    expect(changeLine(address)).toBe("Mailing address → 12 Elm St · Salem, OR · 97302");
    expect(changeLine(phone)).toBe("Phone → 555-0199");
    expect(changeLine(pet)).toBe("Remove pet: Rex");
    expect(memberName({ id: "x", kind: "name" })).toBe("A resident");
  });

  it("shows what is on file for the member's own fields only", () => {
    expect(currentValue(address)).toBe("4 Oak Ave · Salem, OR · 97301");
    expect(currentValue(phone)).toBe("555-0100");
    expect(currentValue(pet)).toBeNull();
    expect(proposedValue({ id: "n", kind: "name", payload: { first_name: "Ann", last_name: "Park" } })).toBe("Ann Park");
  });

  it("words an approved lease", () => {
    expect(leaseToast({ success: true, status: "approved", lease: { tenant: "invited", tenantName: "Tia", unitNumber: "4B" } })).toEqual({
      title: "Lease recorded on Unit 4B",
      description: "Tia was sent an invitation as its tenant.",
    });
    expect(leaseToast({ success: true, status: "approved" })).toBeNull();
  });
});

describe("useProfileChangeDecide", () => {
  const committed = vi.fn();
  beforeEach(() => committed.mockClear());
  const decide = () => useProfileChangeDecide({ orgId: "org-1", onCommitted: committed });

  it("Approve takes the row out at once and writes after the 6 s window", async () => {
    const d = decide();
    d.approve(address);
    expect(d.view([address, phone]).map((r) => r.id)).toEqual(["c2"]);
    expect(toastCalls[0]!.msg).toBe("Approved: Ann Lee");
    expect(toastCalls[0]!.opts.duration).toBe(6000);
    await vi.advanceTimersByTimeAsync(5900);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/change-requests/c1/decide", {
      method: "POST",
      body: { orgId: "org-1", decision: "approve", note: undefined },
    });
    expect(committed).toHaveBeenCalledTimes(1);
    // Still out until the refresh no longer lists it.
    expect(d.view([address]).length).toBe(0);
    d.settle([]);
    expect(d.view([address]).length).toBe(1);
  });

  it("Undo inside the window brings the row back and writes nothing", async () => {
    const d = decide();
    d.approve(address);
    toastCalls[0]!.opts.action.onClick();
    expect(d.view([address]).map((r) => r.id)).toEqual(["c1"]);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(committed).not.toHaveBeenCalled();
  });

  it("a second Approve on a held row does nothing", async () => {
    const d = decide();
    d.approve(address);
    d.approve(address);
    expect(toastCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(6100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("writes what is waiting when the page goes away", async () => {
    const d = decide();
    d.approve(address);
    await d.flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/change-requests/c1/decide", expect.objectContaining({ keepalive: true }));
  });

  it("a failed approval brings the row back and says so", async () => {
    fetchMock.mockRejectedValueOnce({ data: { message: "Already decided" } });
    const d = decide();
    d.approve(address);
    await vi.advanceTimersByTimeAsync(6100);
    expect(error).toHaveBeenCalledWith("Already decided");
    expect(d.view([address]).length).toBe(1);
  });

  it("Decline writes at once with the trimmed reason", async () => {
    const d = decide();
    expect(await d.decline(phone, "  Number is a landline  ")).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/change-requests/c2/decide", {
      method: "POST",
      body: { orgId: "org-1", decision: "reject", note: "Number is a landline" },
    });
    expect(d.view([phone]).length).toBe(0);
  });

  it("Approve selected writes each in turn and counts them", async () => {
    const d = decide();
    const n = await d.approveMany([address, phone, pet]);
    expect(n).toBe(3);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/org/change-requests/c1/decide",
      "/api/org/change-requests/c2/decide",
      "/api/org/change-requests/c3/decide",
    ]);
    expect(success).toHaveBeenCalledWith("Approved 3 changes");
    expect(committed).toHaveBeenCalledTimes(1);
    expect(d.view([address, phone, pet])).toEqual([]);
  });

  it("Approve selected skips a row already held by a swipe", async () => {
    const d = decide();
    d.approve(address);
    expect(await d.approveMany([address, phone])).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/org/change-requests/c2/decide");
  });
});

describe("the swipe actions", () => {
  it("Approve is instant and Decline opens a sheet, within the two-action cap", async () => {
    const { checkSwipeActions } = await import("#core/app/composables/useSwipeRow");
    const run = () => {};
    const res = checkSwipeActions(
      [{ label: "Approve", tone: "accent", run }],
      [{ label: "Decline", tone: "danger", opensSheet: true, run }],
    );
    expect(res.problems).toEqual([]);
    expect(res.leading.map((a) => a.label)).toEqual(["Approve"]);
    expect(res.trailing[0]!.opensSheet).toBe(true);
  });
});
