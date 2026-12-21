import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { chartDatum, chartTip } from "../../core/app/composables/useChartTip";

describe("chartTip", () => {
  it("shows a title, a note, lines and rows", () => {
    const t = chartTip({ title: "Jan", note: "$2,890", lines: ["Jan 1", null], rows: [{ label: "Money in", value: "$1,750", color: "red" }] });
    expect(t.textContent).toBe("Jan · $2,890Jan 1Money in$1,750");
  });

  it("a typed name is text, never markup", () => {
    const t = chartTip({ title: '<img src=x onerror="alert(1)">' });
    expect(t.querySelector("img")).toBeNull();
    expect(t.textContent).toContain("<img");
  });

  it("unwraps the record unovis hands some marks", () => {
    const row = { label: "Jan" };
    expect(chartDatum(row)).toBe(row);
    expect(chartDatum({ datum: row })).toBe(row);
    expect(chartDatum({ data: row })).toBe(row);
  });
});

it("no chart passes VisTooltip a slot: unovis drops it and nothing shows", () => {
  const dir = "app/components/App/Chart/";
  for (const f of readdirSync(dir)) expect(readFileSync(dir + f, "utf8"), f).not.toContain("</VisTooltip>");
});
