/**
 * The phone notice (docs/plan-ux-rollout.md W9.1, D8): To is an audience sheet
 * with the presets and their counts; Send and Schedule end in a confirm that
 * names the recipient count and write nothing on Cancel; a schedule in the
 * past is refused in the sheet; Save draft keeps the audience. It uses the
 * desk composer's routes (save, send) through useEmailSystem.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, resolveComponent } from "vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const confirmMock = vi.fn(async (_o: { title: string }) => true);
const saveDraft = vi.fn(async (_d: any) => ({ success: true, email: { id: "e1", status: "draft", subject: "s" } }));
const sendEmail = vi.fn(async (_d: any) => ({ success: true, emailId: "e1", stats: { total: 2, delivered: 2, failed: 0 } }));
const navigateToOrg = vi.fn();
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useEmailSystem", () => ({ saveDraft, sendEmail }));
vi.stubGlobal("useOrgStorage", () => ({ upload: vi.fn() }));
vi.stubGlobal("useCommsBase", () => ({ path: (p = "") => `/admin/communications${p}` }));
vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg }));
const presenceActive: boolean[] = [];
vi.stubGlobal("useEditingPresence", (_c: string, _id: unknown, active: { value: boolean }) => {
  presenceActive.push(active.value);
  return { others: { value: [] }, active };
});
const { useSaveGuard, useSaveConflict } = await import("#core/app/composables/useSaveGuard");
vi.stubGlobal("useSaveGuard", useSaveGuard);

const { default: NoticeComposer } = await import("../../app/components/Communications/NoticeComposer.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const owner = (id: string, first: string) => ({
  id, first_name: first, last_name: "Owner", email: `${id}@x.test`,
  units: [{ unit_id: { id: `u-${id}` }, member_type: "owner", is_primary_unit: true }],
});
const tenant = (id: string, first: string) => ({
  id, first_name: first, last_name: "Tenant", email: `${id}@x.test`,
  units: [{ unit_id: { id: `u-${id}` }, member_type: "tenant", is_primary_unit: true }],
});
const members = [owner("m1", "Owen"), owner("m2", "Olga"), tenant("m3", "Tess")];

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  emits: ["update:open"],
  setup: (p, { slots }) => () =>
    p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), slots.footer?.()]) : null,
});

function mountComposer(props: Record<string, unknown> = {}) {
  return mount(NoticeComposer, {
    props: { orgId: "org1", members, ...props },
    attachTo: document.body,
    global: {
      components: {
        AppGroupedList: pass(), AppGroupedRow, AppButton, AppBottomSheet, AppInput: field, DateTimeInput: field,
        TiptapEditor: field, Label: pass("label"), Icon: pass("i"),
      },
    },
  });
}

async function write(w: ReturnType<typeof mountComposer>, subject = "Water off Tuesday", body = "<p>From 9 to 11.</p>") {
  await w.find("[data-testid=notice-subject]").setValue(subject);
  await w.findAll("input").find((i) => !i.attributes("data-testid") && i.attributes("type") !== "file")!.setValue(body);
}

beforeEach(() => {
  confirmMock.mockReset().mockResolvedValue(true);
  saveDraft.mockClear();
  sendEmail.mockClear();
  navigateToOrg.mockClear();
});

describe("NoticeComposer", () => {
  it("shows who it goes to, and the presets with their counts in the To sheet", async () => {
    const w = mountComposer();
    expect(w.find("[data-testid=notice-to]").text()).toContain("All members · 3");
    await w.find("[data-testid=notice-to]").trigger("click");
    expect(w.find("[data-testid=notice-preset-owners]").text()).toContain("2");
    expect(w.find("[data-testid=notice-preset-tenants]").text()).toContain("1");
    await w.find("[data-testid=notice-preset-owners]").trigger("click");
    expect(w.find("[data-testid=notice-to]").text()).toContain("Owners · 2");
  });

  it("confirms a send with the recipient count, then saves and sends to those people", async () => {
    const w = mountComposer({ audience: "owners" });
    await write(w);
    await w.find("[data-testid=notice-send]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock.mock.calls[0]![0].title).toBe("Send to 2 members?");
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0]![0];
    expect(sent.recipientIds).toEqual(["m1", "m2"]);
    expect(sent.recipientFilter).toBe("owners");
    expect(sent.contentMode).toBe("visual");
    expect(sent.emailId).toBe("e1");
  });

  it("after an answer that never came, Send, Schedule and Save draft stay off", async () => {
    sendEmail.mockRejectedValueOnce(new Error("Failed to fetch"));
    const w = mountComposer();
    await write(w);
    for (let i = 0; i < 2; i++) {
      await w.find("[data-testid=notice-send]").trigger("click");
      await flushPromises();
    }
    expect(sendEmail).toHaveBeenCalledTimes(1);
    for (const id of ["notice-send", "notice-schedule", "notice-draft"]) {
      expect(w.find(`[data-testid=${id}]`).attributes("disabled")).toBeDefined();
    }
  });

  it("a refused notice can be sent again", async () => {
    sendEmail.mockRejectedValueOnce(Object.assign(new Error("no"), { statusCode: 400 }));
    const w = mountComposer();
    await write(w);
    for (let i = 0; i < 2; i++) {
      await w.find("[data-testid=notice-send]").trigger("click");
      await flushPromises();
    }
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("writes nothing when the send confirm is cancelled", async () => {
    confirmMock.mockResolvedValue(false);
    const w = mountComposer();
    await write(w);
    await w.find("[data-testid=notice-send]").trigger("click");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Send to 3 members?");
    expect(saveDraft).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("asks for a subject before anything else, without a confirm", async () => {
    const w = mountComposer();
    await w.find("[data-testid=notice-send]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=notice-problem]").text()).toBe("Add a subject");
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it("refuses a schedule in the past inside the sheet", async () => {
    const w = mountComposer();
    await write(w);
    await w.find("[data-testid=notice-schedule]").trigger("click");
    await w.find("[data-testid=notice-when]").setValue("2020-01-01T09:00");
    await w.find("[data-testid=notice-schedule-confirm]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=notice-schedule-error]").text()).toBe("Pick a time in the future");
    expect(confirmMock).not.toHaveBeenCalled();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("schedules a future time after a confirm that names the count", async () => {
    const w = mountComposer({ audience: "tenants" });
    await write(w);
    await w.find("[data-testid=notice-schedule]").trigger("click");
    const next = new Date(Date.now() + 2 * 86_400_000);
    const local = new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await w.find("[data-testid=notice-when]").setValue(local);
    await w.find("[data-testid=notice-schedule-confirm]").trigger("click");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Schedule for 1 member?");
    expect(saveDraft).toHaveBeenCalledTimes(1);
    const saved = saveDraft.mock.calls[0]![0];
    expect(saved.status).toBe("scheduled");
    expect(saved.recipientFilter).toBe("tenants");
    expect(new Date(saved.scheduledAt).getTime()).toBeGreaterThan(Date.now());
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("saves a chosen list as a draft, with no confirm", async () => {
    const w = mountComposer();
    await write(w);
    await w.find("[data-testid=notice-to]").trigger("click");
    await w.find("[data-testid=notice-preset-custom]").trigger("click");
    await nextTick();
    await w.findAll("[data-testid=notice-person]").find((r) => r.text().includes("Tess"))!.trigger("click");
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(saveDraft.mock.calls[0]![0]).toMatchObject({ status: "draft", recipientFilter: "custom", recipientIds: ["m3"] });
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications?tab=drafts");
  });

  it("reopens a plain draft with its words and audience", async () => {
    const w = mountComposer({
      emailId: "d1",
      email: { id: "d1", subject: "Pool closed", content: "<p>Repairs.</p>", recipient_filter: "custom", recipient_ids: ["m1"], email_type: "basic" },
    });
    expect((w.find("[data-testid=notice-subject]").element as HTMLInputElement).value).toBe("Pool closed");
    expect(w.find("[data-testid=notice-to]").text()).toContain("1 person");
  });

  it("a draft from the list sends the stamp it opened with; a 409 Review theirs saves nothing and asks for a reread", async () => {
    saveDraft.mockImplementationOnce(async () => {
      throw Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Board", at: null } } });
    });
    const w = mountComposer({
      emailId: "d1",
      email: { id: "d1", subject: "Pool closed", content: "<p>Repairs.</p>", recipient_filter: "all", email_type: "basic", date_updated: "2026-12-19T10:00:00.000Z" },
    });
    await flushPromises();
    await w.find("[data-testid=notice-subject]").setValue("Pool closed till Friday");
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    expect(saveDraft.mock.calls[0]![0]).toMatchObject({ emailId: "d1", expect: { date_updated: "2026-12-19T10:00:00.000Z" } });
    useSaveConflict().choose("theirs");
    await flushPromises();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(w.emitted("reload")).toHaveLength(1);
    expect(navigateToOrg).not.toHaveBeenCalled();
  });

  it("a new notice sends no stamp", async () => {
    const w = mountComposer();
    await write(w);
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    expect("expect" in saveDraft.mock.calls[0]![0]).toBe(false);
  });
});

describe("NoticeComposer CC and BCC", () => {
  const withCopies = {
    id: "d1", subject: "Pool closed", content: "<p>Repairs.</p>", recipient_filter: "all", email_type: "basic",
    cc: ["@board", "a@x.test"], bcc: ["b@x.test"],
  };

  it("shows the lists the email already has and saves them unchanged", async () => {
    const w = mountComposer({ emailId: "d1", email: withCopies });
    expect(w.find("[data-testid=notice-cc]").text()).toContain("Board");
    expect(w.find("[data-testid=notice-cc]").text()).toContain("a@x.test");
    expect(w.find("[data-testid=notice-bcc]").text()).toContain("b@x.test");
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    const sent = saveDraft.mock.calls[0]![0];
    expect(sent.cc).toEqual(["@board", "a@x.test"]);
    expect(sent.bcc).toEqual(["b@x.test"]);
  });

  it("keeps them when it schedules", async () => {
    const w = mountComposer({ emailId: "d1", email: withCopies });
    await w.find("[data-testid=notice-schedule]").trigger("click");
    await w.find("[data-testid=notice-when]").setValue(new Date(Date.now() + 86_400_000).toISOString());
    await w.find("[data-testid=notice-schedule-confirm]").trigger("click");
    await flushPromises();
    const sent = saveDraft.mock.calls[0]![0];
    expect(sent.cc).toEqual(["@board", "a@x.test"]);
    expect(sent.bcc).toEqual(["b@x.test"]);
  });

  it("saves an edit: one address removed, one added", async () => {
    const w = mountComposer({ emailId: "d1", email: withCopies });
    await w.find("[data-testid=notice-cc] [data-testid=notice-copy-remove]").trigger("click");
    await w.find("[data-testid=notice-bcc-input]").setValue("New@X.test");
    await w.find("[data-testid=notice-bcc-add]").trigger("click");
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    const sent = saveDraft.mock.calls[0]![0];
    expect(sent.cc).toEqual(["@board"]);
    expect(sent.bcc).toEqual(["b@x.test", "new@x.test"]);
  });

  it("a new notice sends no lists", async () => {
    const w = mountComposer();
    await write(w);
    await w.find("[data-testid=notice-draft]").trigger("click");
    await flushPromises();
    const sent = saveDraft.mock.calls[0]![0];
    expect(sent.cc).toBeUndefined();
    expect(sent.bcc).toBeUndefined();
  });
});
