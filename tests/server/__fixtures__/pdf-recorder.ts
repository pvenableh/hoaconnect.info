/**
 * Records what a drawing does on a real jsPDF: every mark (text, line, rect,
 * circle, image, link, page change) with the font, colours and line width in
 * force when it was made. Redundant state calls do not show, so two drawings
 * that put the same marks in the same places compare equal.
 */
import type { jsPDF } from "jspdf";

export type Mark = [string, ...unknown[]];

const r3 = (n: unknown) => (typeof n === "number" ? Math.round(n * 1000) / 1000 : n);

export async function recordingPdf(): Promise<{ pdf: jsPDF; marks: Mark[] }> {
  const { jsPDF } = await import("jspdf");
  const target = new jsPDF({ unit: "pt", format: "letter", compress: false });
  const marks: Mark[] = [];
  const state = { font: "", size: 0, text: "", draw: "", fill: "", width: 0 };
  const col = (args: unknown[]) => args.map(r3).join(",");

  const record: Record<string, (args: unknown[]) => void> = {
    setFont: (a) => (state.font = `${a[0]}/${a[1] ?? ""}`),
    setFontSize: (a) => (state.size = a[0] as number),
    setTextColor: (a) => (state.text = col(a)),
    setDrawColor: (a) => (state.draw = col(a)),
    setFillColor: (a) => (state.fill = col(a)),
    setLineWidth: (a) => (state.width = a[0] as number),
    text: (a) => marks.push(["text", a[0], r3(a[1]), r3(a[2]), (a[3] as { align?: string } | undefined)?.align ?? "left", state.font, state.size, state.text]),
    line: (a) => marks.push(["line", ...a.slice(0, 4).map(r3), state.draw, state.width]),
    rect: (a) => {
      const style = String(a[4] ?? "S");
      marks.push(["rect", ...a.slice(0, 4).map(r3), style, style.includes("F") ? state.fill : "", style.includes("D") || style === "S" ? `${state.draw}@${state.width}` : ""]);
    },
    circle: (a) => marks.push(["circle", ...a.slice(0, 3).map(r3), String(a[3]), state.fill]),
    addImage: (a) => marks.push(["image", ...a.slice(2, 6).map(r3)]),
    link: (a) => marks.push(["link", ...a.slice(0, 4).map(r3), (a[4] as { url?: string }).url]),
    addPage: () => marks.push(["addPage"]),
    setPage: (a) => marks.push(["setPage", a[0]]),
  };

  const proxy: jsPDF = new Proxy(target, {
    get(t, prop, receiver) {
      const v = Reflect.get(t, prop, receiver);
      if (typeof v !== "function" || typeof prop !== "string" || !record[prop]) return v;
      return (...args: unknown[]) => {
        record[prop]!(args);
        const out = v.apply(t, args);
        return out === t ? proxy : out;
      };
    },
  });
  return { pdf: proxy, marks };
}
