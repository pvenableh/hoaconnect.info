/**
 * MeetingPaperView (docs/plan-meeting-papers.md §2, §4): every block and callout
 * kind, shared numbering, a result that is a word, and the minutes' status line.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import MeetingPaperView from "../../app/components/MeetingPaperView.vue";
import MeetingPaperItems from "../../app/components/MeetingPaperItems.vue";
import type { PaperBlock } from "../../core/shared/meetings/paper/blocks";

const item = (id: string, text: string, extra: Record<string, unknown> = {}, children: any[] = []) => ({ id, type: "item" as const, text, children, ...extra });

const blocks: PaperBlock[] = [
  { id: "s1", type: "section", title: "Old business" },
  item("i1", "Call to order"),
  item("i2", "Reserves presentation", { presenter: "Dana K.", minutes: 20, note: "Bring the study" }, [
    item("i2a", "Study findings", {}, [item("i2a1", "Roof")]),
    item("i2b", "Funding options"),
  ]),
  { id: "p1", type: "paragraph", text: "First line\nSecond line <b>not bold</b>" },
  { id: "c1", type: "callout", kind: "decisions", title: "Motions", rows: [
    { id: "r1", decision: "Approve the 2027 budget", movedBy: "Lee", seconded: "Park", result: "passed", tally: "4 to 1" },
    { id: "r2", decision: "Repave the lot", movedBy: "Park", seconded: "Lee", result: "tabled" },
  ] },
  { id: "c2", type: "callout", kind: "actions", rows: [{ id: "a1", action: "Get quotes", owner: "Dana", due: "Feb 1" }] },
  { id: "c3", type: "callout", kind: "figures", title: "Key figures", rows: [{ id: "f1", label: "Reserve balance", value: "$212,400" }] },
  { id: "c4", type: "callout", kind: "note", text: "Executive session held;\nno votes taken" },
];

const mountView = (props: Record<string, unknown>) => mount(MeetingPaperView, { props: props as any, global: { components: { MeetingPaperItems } } });

describe("MeetingPaperView", () => {
  it("numbers items with the shared labels, nested, across a section", () => {
    const w = mountView({ kind: "agenda", blocks });
    expect(w.get("[data-testid=paper-section]").text()).toBe("Old business");
    expect(w.findAll("[data-testid=paper-item-label]").map((l) => l.text())).toEqual(["1.", "2.", "a.", "•", "b."]);
    // Nested lists, not a flat run.
    expect(w.findAll("ol ol")).toHaveLength(2);
  });

  it("shows presenter, minutes allotted and the note", () => {
    const w = mountView({ kind: "agenda", blocks });
    expect(w.get("[data-testid=paper-item-meta]").text()).toBe("Dana K. · 20 min");
    expect(w.get("[data-testid=paper-item-note]").text()).toBe("Bring the study");
  });

  it("keeps a paragraph's line breaks and never renders markup", () => {
    const w = mountView({ kind: "agenda", blocks });
    const p = w.get("[data-testid=paper-paragraph]");
    expect(p.classes()).toContain("whitespace-pre-line");
    expect(p.text()).toContain("First line\nSecond line <b>not bold</b>");
    expect(p.find("b").exists()).toBe(false);
  });

  it("draws a decisions callout as a table whose result is a word", () => {
    const w = mountView({ kind: "agenda", blocks });
    const box = w.get("[data-callout=decisions]");
    expect(box.text()).toContain("Motions");
    expect(box.findAll("th").map((h) => h.text())).toEqual(["Decision", "Moved by", "Seconded", "Result"]);
    expect(box.findAll("tbody tr").map((r) => r.findAll("td").pop()!.text())).toEqual(["Passed · 4 to 1", "Tabled"]);
  });

  it("draws actions, figures and note callouts", () => {
    const w = mountView({ kind: "agenda", blocks });
    expect(w.get("[data-callout=actions]").findAll("th").map((h) => h.text())).toEqual(["Action", "Owner", "Due"]);
    expect(w.get("[data-callout=actions] tbody").text()).toContain("Get quotes");
    const fig = w.get("[data-callout=figures]");
    expect(fig.get("th[scope=row]").text()).toBe("Reserve balance");
    expect(fig.text()).toContain("$212,400");
    const note = w.get("[data-callout=note]");
    expect(note.find("table").exists()).toBe(false);
    expect(note.text()).toContain("no votes taken");
  });

  it("agenda shows no approval line; revised shows its date", () => {
    const w = mountView({ kind: "agenda", blocks: [], revisedAt: "2027-01-12" });
    expect(w.find("[data-testid=paper-approval]").exists()).toBe(false);
    expect(w.get("[data-testid=paper-revised]").text()).toBe("Revised Jan 12, 2027");
    expect(w.find("[data-testid=paper-glance]").exists()).toBe(false);
  });

  it("minutes open with decisions at a glance and a draft line until approved", () => {
    const w = mountView({ kind: "minutes", blocks, status: "posted" });
    expect(w.get("[data-testid=paper-approval]").text()).toBe("Draft minutes, not yet approved");
    const glance = w.get("[data-testid=paper-glance]");
    expect(glance.findAll("[data-testid=paper-glance-row]")).toHaveLength(2);
    expect(glance.text()).toContain("Passed · 4 to 1");
    // It leads the paper.
    expect(w.get("article").element.children[1]).toBe(glance.element);
    expect(w.find("[data-testid=paper-revised]").exists()).toBe(false);
  });

  it("approved minutes show the approval date, not the draft line", () => {
    const w = mountView({ kind: "minutes", blocks, status: "approved", approvedAt: "2027-02-11" });
    expect(w.get("[data-testid=paper-approval]").text()).toBe("Approved Feb 11, 2027");
    expect(w.text()).not.toContain("Draft minutes");
  });

  it("offers the actions slot for the PDF link", () => {
    const w = mount(MeetingPaperView, {
      props: { kind: "agenda", blocks: [] } as any,
      slots: { actions: "<a href='/x.pdf'>PDF</a>" },
      global: { components: { MeetingPaperItems } },
    });
    expect(w.get("[data-testid=paper-actions] a").attributes("href")).toBe("/x.pdf");
  });
});

describe("MeetingPaperView quorum (MP.6a)", () => {
  it.each([["Quorum present"], ["No quorum"]])("minutes show %s beside the status", (quorum) => {
    const w = mountView({ kind: "minutes", blocks, status: "posted", quorum });
    expect(w.get("[data-testid=paper-quorum]").text()).toBe(quorum);
  });
  it("not recorded shows nothing", () => {
    expect(mountView({ kind: "minutes", blocks, status: "posted", quorum: null }).find("[data-testid=paper-quorum]").exists()).toBe(false);
  });
  it("an agenda never shows it", () => {
    expect(mountView({ kind: "agenda", blocks, quorum: "Quorum present" }).find("[data-testid=paper-quorum]").exists()).toBe(false);
  });
});
