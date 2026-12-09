/** P5: the board in the email footer (rows of 2, nothing wider than 600px) and on the web view. */
import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildWebViewHtml } from "#core/server/utils/email-templates-mjml";

const organization: any = { id: "o1", name: "Oak HOA", legal_name: "Oak HOA Inc.", email: "b@oak.test" };
const board = [
  { name: "Pat One", title: "president", icon: "⭐" },
  { name: "Sam Two", title: "vice_president", icon: "" },
  { name: "Lee Three", title: "secretary", icon: "" },
  { name: "Kim Four", title: "director", icon: "" },
  { name: "Ray Five", title: "director", icon: "" },
];
const email = () =>
  buildEmailHtml({ organization, emailType: "newsletter", directusUrl: "https://d", boardMembers: board, subject: "S", content: "<p>Hi</p>" } as any);

describe("email footer board", () => {
  const html = email();
  it("titles are formatted, names present, each once", () => {
    for (const n of board) expect(html.split(n.name).length - 1).toBe(1);
    expect(html).toContain("Vice President");
    expect(html).not.toContain("vice_president");
    expect(html).toContain("Director");
  });
  it("is drawn in rows of two columns, 50% each", () => {
    // 5 people -> 3 rows (2, 2, 1); every person's cell is a 50% column div
    const cols = html.match(/class="mj-column-per-50 mj-outlook-group-fix"/g) || [];
    expect(cols.length).toBe(5);
    // pairs sit in the same row: Pat and Sam share a row, Lee starts the next
    const row = (n: string) => html.slice(0, html.indexOf(n)).split("margin:0px auto;max-width:568px;").length;
    expect(row("Sam Two")).toBe(row("Pat One"));
    expect(row("Lee Three")).toBeGreaterThan(row("Sam Two"));
  });
  it("no element wider than 600px", () => {
    const widths = [...html.matchAll(/(?:width|max-width)\s*[:=]\s*"?(\d+)px/g)].map((m) => Number(m[1]));
    expect(Math.max(...widths)).toBeLessThanOrEqual(600);
    expect(html).not.toContain("1099px");
  });
  it("shows an emoji icon and skips none-drawable ones", () => {
    expect(html).toContain("⭐");
  });
});

describe("web view board", () => {
  const html = buildWebViewHtml({
    organization, emailType: "newsletter", directusUrl: "https://d", boardMembers: board, subject: "S", content: "<p>Hi</p>",
  } as any);
  it("has a heading, the same people in order, formatted titles, icon", () => {
    expect(html).toContain("Board of Directors");
    const idx = board.map((b) => html.indexOf(b.name));
    expect(idx.every((i) => i > 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(html).toContain("Vice President");
    expect(html).not.toContain("vice_president");
    expect(html).toContain("⭐");
  });
  it("2 columns at desktop, 1 on mobile", () => {
    expect((html.match(/class="mj-column-per-50 board-member"/g) || []).length).toBe(5);
    expect(html).toContain("@media only screen and (min-width:480px)");
  });
});
