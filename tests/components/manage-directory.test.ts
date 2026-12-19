/**
 * manage/directory as a lookup (docs/plan-ux-rollout.md W8.6): A–Z by last
 * name, a search over name, unit, email and phone, and a row opening a sheet
 * with the person's details and Call · Text · Email. Read-only: no swipe.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, resolveComponent } from "vue";
import { directoryGroups, directoryRow } from "../../app/components/ManageDirectory/directory-rows";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);

const Lookup = (await import("../../app/components/ManageDirectory/Lookup.vue")).default;
const AppAzList = (await import("../../app/components/App/AzList.vue")).default;
const AppContactActions = (await import("../../app/components/App/ContactActions.vue")).default;
const AppGroupedRow = (await import("../../app/components/App/GroupedRow.vue")).default;
const AppGroupedField = (await import("../../app/components/App/GroupedField.vue")).default;

const members = [
  { id: "1", first_name: "Dana", last_name: "Whitfield", email: "dana@example.test", phone: "(555) 123-4567", member_type: "owner", unit: "4B", organization: "o1" },
  { id: "2", first_name: "Ann", last_name: "Lee", email: "ann@example.test", phone: null, member_type: "tenant", unit: "12", organization: "o2" },
  { id: "3", first_name: "Bo", last_name: "Adams", email: null, phone: "555 000 1111", member_type: null, unit: null, organization: "o1" },
  { id: "4", first_name: "Cy", last_name: "Lane", email: "cy@example.test", phone: null, member_type: "owner's property manager", unit: "7", organization: "o1" },
];

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppGroupedList = defineComponent({ props: ["as", "empty", "emptyTitle"], setup: (p, { slots }) => () => (p.empty ? h("p", { class: "empty" }, p.emptyTitle) : h(p.as ?? "div", slots.default?.())) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "button", attrs, slots.default?.()) });
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("div", { "data-testid": "sheet" }, [h("h2", p.title), slots.default?.()]) : null),
});

const mountIt = (props: Record<string, any> = {}) =>
  mount(Lookup, {
    props: { members, ...props },
    global: {
      components: { AppAzList, AppGroupedList, AppGroupedRow, AppGroupedField, AppContactActions, AppBottomSheet, AppButton, AppInput, Icon: pass("i"), AppEmptyState: EmptyStandIn },
    },
  });

const letters = (w: ReturnType<typeof mountIt>) => w.findAll(".az-list__letter").map((x) => x.text());
const names = (w: ReturnType<typeof mountIt>) => w.findAll("[data-testid=directory-row] .type-card").map((x) => x.text());

describe("the directory rows", () => {
  it("file by last name, with unit · residency · community as the meta line", () => {
    const rows = members.map((m) => directoryRow(m, m.organization === "o2" ? "Elsewhere" : "1033 Lenox"));
    expect(directoryGroups(rows, "").map((g) => [g.letter, g.rows.map((r) => r.name)])).toEqual([
      ["A", ["Bo Adams"]],
      ["L", ["Cy Lane", "Ann Lee"]],
      ["W", ["Dana Whitfield"]],
    ]);
    expect(rows[0]!.meta).toBe("Unit 4B · Owner · 1033 Lenox");
    expect(directoryRow(members[2]!).meta).toBe("");
    expect(directoryRow(members[3]!).residency).toBe("Owner's property manager");
  });

  it("search over name, unit, email and phone", () => {
    const rows = members.map((m) => directoryRow(m));
    const hit = (q: string) => directoryGroups(rows, q).flatMap((g) => g.rows.map((r) => r.id));
    expect(hit("lee")).toEqual(["2"]);
    expect(hit("4b")).toEqual(["1"]);
    expect(hit("cy@")).toEqual(["4"]);
    expect(hit("0001111")).toEqual(["3"]);
    expect(hit("555-123")).toEqual(["1"]);
  });
});

describe("ManageDirectoryLookup", () => {
  it("lists A–Z and narrows as you type", async () => {
    const w = mountIt();
    expect(letters(w)).toEqual(["A", "L", "W"]);
    expect(names(w)).toEqual(["Bo Adams", "Cy Lane", "Ann Lee", "Dana Whitfield"]);
    await w.get("[data-testid=az-list-search]").setValue("whit");
    expect(names(w)).toEqual(["Dana Whitfield"]);
    await w.get("[data-testid=az-list-search]").setValue("nobody here");
    expect(w.find(".empty").text()).toBe("No one matches");
  });

  it("starts searched for the query it is given (a Spotlight hit)", () => {
    const w = mountIt({ initialQuery: "whit" });
    expect(names(w)).toEqual(["Dana Whitfield"]);
  });

  it("names each row's community only when given the communities", () => {
    expect(mountIt().text()).not.toContain("Elsewhere");
    const w = mountIt({ communities: { o1: "1033 Lenox", o2: "Elsewhere" } });
    const lee = w.findAll("[data-testid=directory-row]").find((r) => r.text().includes("Ann Lee"))!;
    expect(lee.text()).toContain("Unit 12 · Tenant · Elsewhere");
  });

  it("opens a sheet with the person's details and Call · Text · Email", async () => {
    const w = mountIt({ communities: { o1: "1033 Lenox", o2: "Elsewhere" } });
    expect(w.find("[data-testid=sheet]").exists()).toBe(false);
    await w.findAll("[data-testid=directory-row]").at(-1)!.trigger("click");
    await nextTick();
    const sheet = w.get("[data-testid=sheet]");
    expect(sheet.get("h2").text()).toBe("Dana Whitfield");
    expect(sheet.findAll("[data-testid=contact-actions] a").map((a) => [a.text(), a.attributes("href"), a.attributes("aria-label")])).toEqual([
      ["Call", "tel:5551234567", "Call Dana Whitfield"],
      ["Text", "sms:5551234567", "Text Dana Whitfield"],
      ["Email", "mailto:dana@example.test", "Email Dana Whitfield"],
    ]);
    const fields = sheet.findAll(".grouped-field").map((f) => [f.get("dt").text(), f.get("dd").text()]);
    expect(fields).toEqual([
      ["Unit", "4B"],
      ["Residency", "Owner"],
      ["Community", "1033 Lenox"],
      ["Email", "dana@example.test"],
      ["Phone", "(555) 123-4567"],
    ]);
  });

  it("leaves out a verb with nothing to reach", async () => {
    const w = mountIt();
    await w.findAll("[data-testid=directory-row]")[0]!.trigger("click");
    expect(w.get("[data-testid=sheet]").findAll("[data-testid=contact-actions] a").map((a) => a.text())).toEqual(["Call", "Text"]);
  });

  it("is read-only: rows are buttons, with no swipe and no edit", () => {
    const src = readFileSync(join(__dirname, "../../app/components/ManageDirectory/Lookup.vue"), "utf8");
    expect(src).not.toMatch(/AppSwipeRow|\$fetch|method:/);
    const page = readFileSync(join(__dirname, "../../app/pages/[slug]/manage/directory/index.vue"), "utf8");
    expect(page).toContain("<ManageDirectoryLookup");
    expect(page).toContain('managerCapability: "directory"');
    expect(page).toMatch(/orgIds: otherOrgIds\.value\.join\(","\)/);
  });
});
