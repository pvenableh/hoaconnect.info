/**
 * receivablesAccessFrom (core/server/utils/billing-access.ts): the `billing`
 * gate, from rows a route already read (docs/spec-receivables.md §3).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "u-me";
let userId: string;

const member = (over: Record<string, unknown> = {}) => ({
  id: "m-me",
  user: userId,
  status: "active",
  role: null,
  manager_permissions: null,
  ...over,
});
const seat = (office: string, uid = userId) => ({ userId: uid, office }) as any;

beforeEach(async () => {
  userId = ME;
  vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: userId } }));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("orgHatsFrom", (await import("#core/server/utils/money-access")).orgHatsFrom);
});

async function access(members: any[], seats: any[] = []) {
  const { receivablesAccessFrom } = await import("#core/server/utils/billing-access");
  return receivablesAccessFrom({} as any, members, seats);
}

describe("receivablesAccessFrom", () => {
  it("admin reads, records and reverses", async () => {
    expect(await access([member({ role: "role-admin" })])).toMatchObject({ isAdmin: true, canRead: true, canRecord: true, canReverse: true });
  });

  it("every board seat reads and records, none reverses", async () => {
    for (const office of ["president", "treasurer", "vice_president", "secretary", "director"]) {
      const a = await access([member()], [seat(office)]);
      expect(a, office).toMatchObject({ canRead: true, canRecord: true, canReverse: false });
    }
  });

  it("a manager without billing has nothing, even with Full service grants", async () => {
    const grants = { inquiries: true, projects: true, directory: true, security: false };
    expect(await access([member({ role: "role-pm", manager_permissions: grants })])).toMatchObject({ canRead: false, canRecord: false, canReverse: false });
    expect(await access([member({ role: "role-pm", manager_permissions: null })])).toMatchObject({ canRead: false, canRecord: false });
  });

  it("a manager with billing reads and records, never reverses", async () => {
    const a = await access([member({ role: "role-pm", manager_permissions: { billing: true } })]);
    expect(a).toMatchObject({ canRead: true, canRecord: true, canReverse: false, isAdmin: false });
  });

  it("billing set to anything but true does not count", async () => {
    expect((await access([member({ role: "role-pm", manager_permissions: { billing: "yes" } })])).canRead).toBe(false);
  });

  it("an owner has none of it", async () => {
    expect(await access([member()])).toMatchObject({ canRead: false, canRecord: false, canReverse: false });
  });

  it("an inactive manager with billing has none of it", async () => {
    const a = await access([member({ role: "role-pm", status: "inactive", manager_permissions: { billing: true } })]);
    expect(a).toMatchObject({ canRead: false, canRecord: false });
  });

  it("someone else's membership or seat does not count", async () => {
    const a = await access([member({ user: "u-other", role: "role-pm", manager_permissions: { billing: true } })], [seat("president", "u-other")]);
    expect(a).toMatchObject({ canRead: false, canRecord: false });
  });

  it("the require helpers 403 without the right", async () => {
    const { requireReceivablesReadFrom, requireReceivablesRecordFrom } = await import("#core/server/utils/billing-access");
    await expect(requireReceivablesReadFrom({} as any, [member()], [])).rejects.toMatchObject({ statusCode: 403 });
    await expect(requireReceivablesRecordFrom({} as any, [member()], [])).rejects.toMatchObject({ statusCode: 403 });
    await expect(requireReceivablesRecordFrom({} as any, [member({ role: "role-pm", manager_permissions: { billing: true } })], [])).resolves.toMatchObject({ canRecord: true });
  });
});
