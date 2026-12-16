/**
 * The email of a posted meeting paper (docs/plan-meeting-papers.md §7): what it
 * says and what it shows, as plain data and escaped HTML. Pure: no Nuxt, no
 * Directus, no MJML (the template, `meeting-paper.mjml`, only lays this out).
 *
 * The rows come from `meetingPaperLayout`, the PDF's own rows, so the email,
 * the page and the PDF are drawn from the same posted blocks (rule 2). An
 * agenda is shown whole. Minutes show the decisions at a glance and the action
 * items, then "Read the full minutes".
 *
 * Every value from a paper goes through `esc` on its way into HTML; a paper
 * stores text and nothing here ever lets it become markup (rule 1).
 */
import type { ActionRow, PaperBlock, PaperKind, PaperStatus } from "./blocks";
import { displayUrl, meetingPaperLayout, type PaperLayoutInput, type PdfRow, type TableColumn } from "./layout";

export interface PaperEmailInput {
  kind: PaperKind;
  status: PaperStatus;
  blocks: readonly PaperBlock[];
  meeting: PaperLayoutInput["meeting"];
  /** The meeting's recorded quorum; minutes only. */
  quorum?: string | null;
  community: string;
  timeZone: string;
  /** The posted paper has been posted before: say it was updated. */
  revised?: boolean;
}

export interface PaperEmail {
  subject: string;
  /** The meeting's title. */
  heading: string;
  /** The letter's title line: the meeting with its date ("Board Meeting: December 17, 2026"), once. */
  letterTitle: string;
  /** "Agenda", "Minutes", "Draft minutes". */
  kindWord: string;
  /** One sentence above the facts. */
  intro: string;
  when: string | null;
  where: string | null;
  /** The video link, only when it is an http(s) address. */
  joinUrl: string | null;
  joinText: string | null;
  /** Rows drawn in the body. */
  rows: PdfRow[];
  /** Minutes: the line that leads to the rest, or null when the email is the whole paper. */
  more: string | null;
  openLabel: string;
  pdfLabel: string;
  /** The plain-text part, without the links (the sender adds them). */
  text: string;
}

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Only a web address becomes a link; anything else is text. */
export const safeHref = (url: string | null | undefined): string | null => {
  const u = (url ?? "").trim();
  return /^https?:\/\/[^\s<>"']+$/i.test(u) ? u : null;
};

const shortDate = (iso: string | null | undefined, timeZone: string): string | null => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(t));
  } catch {
    return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date(t));
  }
};

/** The action items of a set of minutes, as one table row. Null when there are none. */
function actionItemsRow(blocks: readonly PaperBlock[]): PdfRow | null {
  const rows: ActionRow[] = [];
  for (const b of blocks) if (b.type === "callout" && b.kind === "actions") rows.push(...b.rows.filter((r) => r.action || r.owner || r.due));
  if (!rows.length) return null;
  return {
    kind: "table",
    title: "Action items",
    columns: [
      { label: "Action", weight: 4 },
      { label: "Owner", weight: 2 },
      { label: "Due", weight: 1.4 },
    ],
    rows: rows.map((r) => [r.action, r.owner, r.due]),
  };
}

/** The title with its date, unless the title already says it. */
function letterTitle(title: string, when: string | null): string {
  const date = when?.split(" · ")[0]?.replace(/^\w+, /, "");
  const monthDay = date?.replace(/, \d{4}$/, "");
  return !date || (monthDay && title.toLowerCase().includes(monthDay.toLowerCase())) ? title : `${title}: ${date}`;
}

export function meetingPaperEmail(input: PaperEmailInput): PaperEmail {
  const minutes = input.kind === "minutes";
  const layout = meetingPaperLayout({
    kind: input.kind,
    status: input.status,
    blocks: input.blocks,
    meeting: input.meeting,
    attendees: [],
    quorum: input.quorum ?? null,
    community: input.community,
    timeZone: input.timeZone,
  });
  const draftMinutes = minutes && input.status !== "approved";
  const kindWord = !minutes ? "Agenda" : draftMinutes ? "Draft minutes" : "Minutes";
  const day = shortDate(input.meeting.meeting_date, input.timeZone);
  const subject = `${kindWord}: ${layout.title}${day ? `, ${day}` : ""}`;

  let rows: PdfRow[];
  let more: string | null = null;
  if (!minutes) {
    rows = layout.groups.flatMap((g) => g.rows);
  } else {
    // What the minutes decided, and who has what to do: the rest is one click away.
    const glance = layout.groups.flatMap((g) => g.rows).find((r) => r.kind === "table" && r.title === "Decisions at a glance");
    const actions = actionItemsRow(input.blocks);
    // The quorum leads: it is in the layout's attendance row, which the email otherwise leaves out.
    const quorum = layout.groups.flatMap((g) => g.rows).find((r) => r.kind === "attendance")?.quorum;
    rows = [quorum ? ({ kind: "paragraph", text: quorum } as PdfRow) : null, glance, actions].filter((r): r is PdfRow => !!r);
    more = "Read the full minutes";
  }

  // Minutes are of a meeting that is over: no way in to offer.
  const joinUrl = minutes ? null : safeHref(input.meeting.virtual_url);
  const intro = minutes
    ? `${draftMinutes ? "Draft minutes" : "The minutes"} of ${layout.title}${input.revised ? " were updated" : " are posted"}${draftMinutes ? " and not yet approved" : ""}.`
    : input.revised ? "The agenda was updated. Below are the meeting's date and time and the current agenda." : "Below are the meeting's date, time and agenda.";

  const email: PaperEmail = {
    subject,
    heading: layout.title,
    letterTitle: letterTitle(layout.title, layout.when),
    kindWord,
    intro,
    when: layout.when,
    where: layout.where,
    joinUrl,
    joinText: minutes ? null : layout.join,
    rows,
    more,
    openLabel: minutes ? "Read the full minutes" : "Open the agenda",
    pdfLabel: "Download the PDF",
    text: "",
  };
  email.text = paperEmailText(email);
  return email;
}

// ── Plain text ──────────────────────────────────────────────────────────────

function rowText(r: PdfRow): string[] {
  switch (r.kind) {
    case "section":
      return ["", r.title.toUpperCase()];
    case "item": {
      const pad = "   ".repeat(r.depth);
      const head = `${pad}${r.label} ${r.text}${r.detail ? ` (${r.detail})` : ""}`;
      return [head, ...(r.note ? [`${pad}   ${r.note}`] : [])];
    }
    case "paragraph":
      return ["", r.text];
    case "box":
      return ["", ...(r.title ? [r.title] : []), r.text];
    case "table":
      return ["", ...(r.title ? [r.title] : []), ...r.rows.map((cells) => cells.filter(Boolean).join(" · "))];
    case "attendance":
      return [];
  }
}

export function paperEmailText(e: Pick<PaperEmail, "intro" | "when" | "where" | "joinText" | "joinUrl" | "rows" | "more">): string {
  const lines = [e.intro, ""];
  if (e.when) lines.push(`When: ${e.when}`);
  if (e.where) lines.push(`Where: ${e.where}`);
  if (e.joinUrl) lines.push(`Video: ${e.joinUrl}`);
  else if (e.joinText) lines.push(e.joinText);
  for (const r of e.rows) lines.push(...rowText(r));
  if (e.more) lines.push("", `${e.more}.`);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ── HTML ────────────────────────────────────────────────────────────────────

const lines = (s: string) => esc(s).replace(/\r?\n/g, "<br />");

const SECTION = "margin:22px 0 6px 0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#333333;";

function itemHtml(r: Extract<PdfRow, { kind: "item" }>): string {
  const indent = r.depth * 20;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:0 0 6px 0;">
<tr>
<td style="width:24px;padding:0 0 0 ${indent}px;vertical-align:top;color:#333333;font-size:14px;line-height:1.5;white-space:nowrap;">${esc(r.label)}</td>
<td style="vertical-align:top;color:#333333;font-size:14px;line-height:1.5;padding-left:6px;">${esc(r.text)}${r.detail ? `<br /><span style="color:#6b7280;font-size:13px;">${esc(r.detail)}</span>` : ""}${r.note ? `<br /><span style="color:#4b5563;font-size:13px;font-style:italic;">${lines(r.note)}</span>` : ""}</td>
</tr>
</table>`;
}

/**
 * A wide table (decisions: four columns) is drawn as stacked rows so it reads on a phone, where four columns
 * leave each one a few letters wide: the first column on top, the other labelled columns under it in a
 * muted line, and the bold column (the result, a word) at the right. Narrower tables keep their columns.
 */
function tableHtml(r: Extract<PdfRow, { kind: "table" }>): string {
  const caption = r.title ? `<p style="${SECTION}">${esc(r.title)}</p>` : "";
  const wrap = (inner: string) =>
    `${caption}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;margin:0 0 8px 0;">
${inner}
</table>`;
  const bold = r.columns.findIndex((c) => c.bold);

  if (r.columns.length >= 4 && bold > 0) {
    const meta = (cells: string[]) =>
      r.columns
        .map((c, i) => (i === 0 || i === bold || !cells[i] ? "" : `${esc(c.label)}: ${esc(cells[i])}`))
        .filter(Boolean)
        .join(" &nbsp;·&nbsp; ");
    return wrap(
      r.rows
        .map((cells) => {
          const m = meta(cells);
          return `<tr>
<td style="padding:8px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top;color:#111827;font-size:14px;line-height:1.4;">${esc(cells[0])}${m ? `<br /><span style="color:#6b7280;font-size:12px;">${m}</span>` : ""}</td>
<td style="padding:8px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top;text-align:right;white-space:nowrap;color:#111827;font-size:13px;font-weight:700;">${esc(cells[bold])}</td>
</tr>`;
        })
        .join("\n")
    );
  }

  const total = r.columns.reduce((n, c) => n + c.weight, 0) || 1;
  // A column of short values (a date, a figure) keeps each on one line.
  const short = r.columns.map((_, i) => r.rows.every((cells) => (cells[i] ?? "").length <= 14));
  const th = (c: TableColumn, i: number) =>
    `<th align="left" style="${i === 0 ? `width:${Math.round((c.weight / total) * 100)}%;` : ""}padding:6px 8px;background:#f3f4f6;border-bottom:1px solid #d1d5db;color:#374151;font-size:12px;font-weight:700;text-align:left;vertical-align:bottom;">${esc(c.label)}</th>`;
  const td = (c: TableColumn, i: number, v: string) =>
    `<td style="padding:7px 8px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;line-height:1.4;vertical-align:top;${c.bold ? "font-weight:700;" : ""}${short[i] || c.bold ? "white-space:nowrap;" : ""}">${esc(v)}</td>`;
  return wrap(`<tr>${r.columns.map(th).join("")}</tr>
${r.rows.map((cells) => `<tr>${r.columns.map((c, i) => td(c, i, cells[i] ?? "")).join("")}</tr>`).join("\n")}`);
}

function rowHtml(r: PdfRow): string {
  switch (r.kind) {
    case "section":
      return `<p style="${SECTION}border-bottom:1px solid #e5e7eb;padding-bottom:4px;">${esc(r.title)}</p>`;
    case "item":
      return itemHtml(r);
    case "paragraph":
      return `<p style="margin:0 0 10px 0;color:#333333;font-size:14px;line-height:1.6;">${lines(r.text)}</p>`;
    case "box":
      return `${r.title ? `<p style="${SECTION}">${esc(r.title)}</p>` : ""}<div style="border:1px solid #d1d5db;background:#f9fafb;padding:10px 12px;margin:0 0 10px 0;color:#374151;font-size:14px;line-height:1.5;">${lines(r.text)}</div>`;
    case "table":
      return tableHtml(r);
    case "attendance":
      return "";
  }
}

/** The paper's rows as HTML for one `<mj-text>`. Everything escaped. */
export function paperEmailBodyHtml(rows: readonly PdfRow[]): string {
  return rows.map(rowHtml).filter(Boolean).join("\n");
}

const FACT_LABEL = "color:#757575;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;";

/** Date, time, place and the video link as the letter's bullets (escaped). */
export function paperFactRows(e: Pick<PaperEmail, "when" | "where" | "joinUrl" | "joinText">): string {
  const row = (label: string, valueHtml: string) => `<li style="margin:0 0 6px 0;"><span style="${FACT_LABEL}">${esc(label)}:</span> <strong>${valueHtml}</strong></li>`;
  const out: string[] = [];
  const [day, time] = (e.when ?? "").split(" · ");
  if (day) out.push(row("Date", esc(day)));
  if (time) out.push(row("Time", esc(time)));
  if (e.where) out.push(row("Location", esc(e.where)));
  if (e.joinUrl) {
    const label = /^https?:\/\/([^/]+\.)?zoom\.us\//i.test(e.joinUrl) ? "Zoom link" : "Video link";
    out.push(row(label, `<a href="${esc(e.joinUrl)}" style="color:#333333;word-break:break-all;">${esc(displayUrl(e.joinUrl))}</a>`));
  } else if (e.joinText) out.push(row("Video", esc(e.joinText.replace(/^Join by video:\s*/i, ""))));
  return out.join("\n");
}
