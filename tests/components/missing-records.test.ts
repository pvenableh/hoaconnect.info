import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import MissingRecords from "../../app/components/Finance/MissingRecords.vue";

const mountIt = (records: any) =>
  mount(MissingRecords, { props: { records }, global: { stubs: { Icon: true } } });
const gap = { from: "2026-06", to: "2026-11", months: 6, start: "2026-06-01", end: "2026-11-30", label: "Jun–Nov 2026 (6 months)" };

describe("MissingRecords", () => {
  it("lists a gap and emits its period for the upload", async () => {
    const w = mountIt({ hasStatements: true, gaps: [gap], draftsWaiting: 0, fundsMissingOpening: [] });
    expect(w.text()).toContain("Bank statements missing: Jun–Nov 2026 (6 months)");
    expect(w.find("[data-record=drafts-waiting]").exists()).toBe(false);
    await w.get("[data-testid=upload-gap]").trigger("click");
    expect(w.emitted("upload")![0]).toEqual([{ start: "2026-06-01", end: "2026-11-30" }]);
  });
  it("says every month is covered when clean", () => {
    const w = mountIt({ hasStatements: true, gaps: [], draftsWaiting: 0, fundsMissingOpening: [] });
    expect(w.find("[data-record=statements-ok]").exists()).toBe(true);
    expect(w.find("[data-record=statement-gap]").exists()).toBe(false);
  });
  it("with no published statement, says so and never claims coverage", () => {
    const w = mountIt({ hasStatements: false, gaps: [], draftsWaiting: 1, fundsMissingOpening: [] });
    expect(w.find("[data-record=statements-none]").exists()).toBe(true);
    expect(w.find("[data-record=statements-ok]").exists()).toBe(false);
    expect(w.get("[data-record=drafts-waiting]").text()).toBe("1 draft waiting to publish");
  });
  it("notes drafts waiting to publish, and funds with no opening balance", () => {
    const w = mountIt({ hasStatements: true, gaps: [gap], draftsWaiting: 2, fundsMissingOpening: [{ id: "f1", name: "Reserve" }] });
    expect(w.get("[data-record=drafts-waiting]").text()).toBe("2 drafts waiting to publish");
    expect(w.get("[data-record=fund-opening]").text()).toContain("Reserve: no opening balance set");
  });
});
