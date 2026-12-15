/**
 * Members on a phone (docs/plan-ux-rollout.md W8.2, 2.9 "Member management"):
 * a sticky search over an A–Z list, the Filter sheet, and selection whose two
 * verbs (Invite selected, Resend selected) send email and so end in a confirm
 * naming the count. No swipe on Members (2.3). Import is a desk tool (2.8).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import { invitePlan, inviteConfirmText, resendConfirmText } from "#core/shared/members/roster-filters";
import type { MemberOnboarding } from "#core/shared/members/onboarding";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";

const success = vi.fn();
const warning = vi.fn();
const error = vi.fn();
vi.mock("vue-sonner", () => ({
  toast: Object.assign(vi.fn(), { success: (...a: unknown[]) => success(...a), warning: (...a: unknown[]) => warning(...a), error: (...a: unknown[]) => error(...a) }),
}));
const fetchMock = vi.fn(async (..._a: unknown[]): Promise<any> => ({ created: 1, results: [{ name: "Cal Adams", email: "cal@x.test", error: null }] }));
vi.stubGlobal("$fetch", fetchMock);

const { useMemberInvites } = await import("../../core/app/composables/useMemberInvites");

const on = (state: MemberOnboarding["state"], invitationId: string | null = null): MemberOnboarding => ({
  state,
  label: state,
  expired: false,
  invitationId,
  invitedAt: null,
  lastInvitationStatus: null,
});
const unit = (n: string) => ({ is_primary_unit: true, unit_id: { id: `u${n}`, unit_number: n } });
const ava = { id: "1", first_name: "Ava", last_name: "Bennett", email: "ava@x.test", status: "active", units: [unit("101")] };
const cal = { id: "2", first_name: "Cal", last_name: "Adams", email: "cal@x.test", status: "active", units: [] };
const dee = { id: "3", first_name: "Dee", last_name: "Cole", email: "dee@x.test", status: "active", units: [unit("102")] };
const eli = { id: "4", first_name: "Eli", last_name: "Diaz", email: "", status: "active", units: [unit("104")] };
const onboarding = new Map<string, MemberOnboarding>([
  ["1", on("account")],
  ["2", on("not_invited")],
  ["3", on("invited", "inv-3")],
  ["4", on("not_invited")],
]);
const onboardingOf = (m: { id: string }) => onboarding.get(m.id) ?? null;

beforeEach(() => {
  fetchMock.mockClear();
  success.mockClear();
  warning.mockClear();
});

describe("Invite selected and Resend selected", () => {
  it("sends invitations only to members not on the portal with an email; Resend only to waiting invitations", () => {
    const plan = invitePlan([ava, cal, dee, eli], onboardingOf);
    expect(plan.invite.map((m) => m.id)).toEqual(["2"]);
    expect(plan.resend).toEqual([{ member: dee, invitationId: "inv-3" }]);
    expect(plan.neither.map((m) => m.id)).toEqual(["1", "4"]);
  });

  it("names the count in each confirm, and who is left out", () => {
    const plan = invitePlan([ava, cal, dee, eli], onboardingOf);
    expect(inviteConfirmText(plan)).toEqual({
      title: "Invite 1 member?",
      body: "Each gets an email invitation to join the portal. 3 selected members are left out: already invited, on the portal, archived or without an email.",
      confirmLabel: "Send Invitation",
    });
    expect(resendConfirmText(plan).title).toBe("Resend 1 invitation?");
    expect(inviteConfirmText(invitePlan([ava], onboardingOf)).title).toBe("No one selected can be invited");
    expect(resendConfirmText(invitePlan([cal, cal], onboardingOf)).title).toBe("No invitation to resend");
  });

  it("invites through the bulk route, as owner or tenant with the unit number", async () => {
    const { inviteMany } = useMemberInvites("org-1");
    await inviteMany([cal, { ...dee, units: [{ is_primary_unit: true, member_type: "tenant", unit_id: { id: "u102", unit_number: "102" } }] }]);
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/invite-members", {
      method: "POST",
      body: {
        organizationId: "org-1",
        rows: [
          { line: 1, firstName: "Cal", lastName: "Adams", email: "cal@x.test", unit: "", type: "owner" },
          { line: 2, firstName: "Dee", lastName: "Cole", email: "dee@x.test", unit: "102", type: "tenant" },
        ],
      },
    });
    expect(success).toHaveBeenCalledWith("Invited 1 member");
  });

  it("resends one call per invitation", async () => {
    fetchMock.mockResolvedValue({ success: true });
    const { resendMany } = useMemberInvites("org-1");
    expect(await resendMany(["inv-3", "inv-9"])).toBe(2);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/hoa/resend-invitation", "/api/hoa/resend-invitation"]);
    expect(success).toHaveBeenCalledWith("Resent 2 invitations");
  });
});

describe("MembersRoster on a phone", () => {
  vi.stubGlobal("useMediaQuery", () => ref(true));
  vi.stubGlobal("usePhoneLayout", () => ref(true));
vi.stubGlobal("useDeskLink", useDeskLink);
  vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
  vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
  const inviteMany = vi.fn();
  vi.stubGlobal("useMemberInvites", () => ({ busy: ref(false), inviteMany, resendMany: vi.fn() }));
  const pass = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, [slots.default?.(), slots.toolbar?.()]) });
  const AppGroupedRow = defineComponent({
    props: ["title", "meta", "status", "statusLabel", "button"],
    emits: ["click"],
    setup: (p, { attrs, emit, slots }) => () => h("button", { ...attrs, onClick: () => emit("click") }, [`${p.title} | ${p.meta}`, slots.trailing?.()]),
  });
  const AppInput = defineComponent({
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
  });

  async function mountRoster() {
    const Roster = (await import("../../app/components/Members/Roster.vue")).default;
    const AzList = (await import("../../app/components/App/AzList.vue")).default;
    return mount(Roster, {
      props: {
        members: [ava, cal, dee, eli],
        allMembers: [ava, cal, dee, eli],
        invitations: [],
        onboarding,
        emailStatus: { available: ref(false), statusFor: () => null, clear: vi.fn() } as any,
        helperAreasOf: () => [],
        isPostingPaused: () => false,
        canMessage: () => false,
        roleLabel: () => "Member",
        organizationId: "org-1",
      },
      global: {
        components: { AppDeskOnly,
          AppAzList: AzList,
          AppGroupedRow,
          AppInput,
          AppGroupedList: pass("ul"),
          AppFilterSheet: pass("div"),
          AppSelectionBar: defineComponent({ props: ["count", "actions", "noun", "more"], setup: (p) => () => h("div", { "data-testid": "bar" }, `${p.count} | ${p.actions.map((a: any) => a.label).join(",")}`) }),
          AdminPeopleGlance: pass("div"),
          Alert: pass("div"),
          AlertTitle: pass("div"),
          AlertDescription: pass("div"),
          AppButton: pass("button"),
          Icon: pass("i"),
          Label: pass("label"),
          AppSwitch: pass("input"),
          NuxtLink: pass("a"),
        },
      },
    });
  }

  it("groups A–Z by last name with unit and residency, and searches", async () => {
    const w = await mountRoster();
    expect(w.findAll(".az-list__letter").map((e) => e.text())).toEqual(["A", "B", "C", "D"]);
    const rows = () => w.findAll('[data-testid="member-phone-row"]').map((r) => r.text());
    expect(rows()[1]).toBe("Ava Bennett | Unit 101");
    expect(rows()[0]).toBe("Cal Adams | No unit");
    await w.get("#az-list-search").setValue("102");
    expect(rows()).toEqual(["Dee Cole | Unit 102"]);
  });

  it("a tap opens the member; Select turns taps into toggles and shows the bar's two verbs", async () => {
    const w = await mountRoster();
    await w.findAll('[data-testid="member-phone-row"]')[0]!.trigger("click");
    expect(w.emitted("open")?.[0]?.[0]).toMatchObject({ id: "2" });
    (w.vm as any).enterSelection();
    await nextTick();
    await w.findAll('[data-testid="member-phone-row"]')[0]!.trigger("click");
    await w.findAll('[data-testid="member-phone-row"]')[2]!.trigger("click");
    expect(w.get('[data-testid="bar"]').text()).toBe("2 | Invite Selected,Resend Selected");
    expect(w.emitted("open")).toHaveLength(1);
  });

  // The selection was dropped whatever came back, so a failed send meant picking everyone again.
  it("keeps the selection when no invitation went out, and sends once for two presses", async () => {
    inviteMany.mockClear();
    const w = await mountRoster();
    const vm = w.vm as any;
    vm.enterSelection(cal);
    await nextTick();
    inviteMany.mockResolvedValue(0);
    await Promise.all([vm.bulkActions[0].run(), vm.bulkActions[0].run()]);
    expect(inviteMany).toHaveBeenCalledTimes(1);
    expect([...vm.selectedIds]).toEqual(["2"]);
    expect(w.emitted("invited")).toBeUndefined();
    inviteMany.mockResolvedValue(1);
    await vm.bulkActions[0].run();
    expect(vm.selectedIds.size).toBe(0);
  });
});

describe("the page's rules", () => {
  const page = readFileSync(join(__dirname, "../../app/components/pages/MembersPage.vue"), "utf8");
  const roster = readFileSync(join(__dirname, "../../app/components/Members/Roster.vue"), "utf8");
  it("no swipe on Members (2.3)", () => {
    expect(roster).not.toMatch(/AppSwipeRow|AppSwipeList/);
  });
  it("Members · Pending on a phone; Import is copied for a computer (2.8)", () => {
    expect(page).toMatch(/t\.value === "members" \|\| t\.value === "pending"/);
    expect(page).toContain('label: "Import from a computer"');
  });
  it("both selection verbs are outward (always confirmed)", () => {
    expect(roster.match(/outward: true/g)).toHaveLength(2);
  });
});
