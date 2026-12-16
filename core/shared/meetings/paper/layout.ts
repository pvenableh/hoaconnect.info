/**
 * The PDF's rows (docs/plan-meeting-papers.md §6): a pure function from a paper,
 * its meeting and the meeting's attendees to what the drawing code puts on the
 * page. All the decisions live here (what is shown, in what order, what is
 * left out when empty, what stays together on a page), so the tests read rows,
 * not pixels, and the drawing is only geometry.
 *
 * Numbering comes from `paperRows` and the decisions table from
 * `gatherDecisions`; neither is redone here.
 *
 * Order: header facts, the DRAFT line (minutes until approved), attendance,
 * decisions at a glance, then the paper's own blocks, then signature lines.
 *
 * Pure: no Nuxt, no Directus, no jsPDF.
 */
import { attendeeRole } from "./attendance";
import type { CalloutBlock, ItemBlock, PaperBlock, PaperKind, PaperStatus } from "./blocks";
import { gatherDecisions, resultText } from "./decisions";
import { paperRows } from "./numbering";
import { quorumText } from "./quorum";

export type Rgb = [number, number, number];

export interface PaperLayoutMeeting {
  title: string | null;
  meeting_date: string | null;
  end_date?: string | null;
  location?: string | null;
  virtual_url?: string | null;
}

export interface PaperLayoutAttendee {
  name: string;
  /** Null counts as present: it is what the attendee form saves by default. */
  attendance: "present" | "absent" | "excused" | "proxy" | null;
  role?: string | null;
}

export interface PaperLayoutInput {
  kind: PaperKind;
  status: PaperStatus;
  blocks: readonly PaperBlock[];
  meeting: PaperLayoutMeeting;
  attendees: readonly PaperLayoutAttendee[];
  /** The meeting's recorded quorum ("met", "not_met", or not recorded). Minutes only. */
  quorum?: string | null;
  community: string;
  /** IANA zone of the community; the meeting's wall clock. */
  timeZone: string;
  postedAt?: string | null;
  revisedAt?: string | null;
  approvedAt?: string | null;
  /** A fresh draw of the working copy for someone who works meetings, not what members see. */
  preview?: boolean;
  /** Blank signature lines at the end of minutes, for signing on paper. On unless turned off. */
  signatures?: boolean;
  /** Signed minutes: the line that replaces the blank ones ("Signed by Jane Smith, Secretary, January 14, 2027"). */
  signature?: { line: string } | null;
}

export interface TableColumn {
  label: string;
  /** Relative width. */
  weight: number;
  /** The cell is drawn bold: a decision's result is a word, never colour alone. */
  bold?: boolean;
}

export type PdfRow =
  | { kind: "section"; title: string }
  | { kind: "item"; depth: number; label: string; text: string; detail: string; note: string }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; title: string | null; columns: TableColumn[]; rows: string[][] }
  | { kind: "box"; title: string | null; text: string }
  | { kind: "attendance"; present: string[]; absent: string[]; quorum: string | null };

/** Rows that stay together on one page when they fit on one. */
export interface PdfGroup {
  keep: boolean;
  rows: PdfRow[];
}

export interface PaperLayout {
  kind: PaperKind;
  /** "AGENDA" or "MINUTES". */
  kindLabel: string;
  community: string;
  title: string;
  when: string | null;
  where: string | null;
  /** "Join by video: zoom.us/j/123", and the link itself for the PDF to make clickable. */
  join: string | null;
  joinUrl: string | null;
  /** "DRAFT — NOT YET APPROVED", or null. */
  draftLine: string | null;
  /** The page footer's left side. */
  footer: string;
  /** Running head on pages after the first. */
  running: string;
  groups: PdfGroup[];
  /** The blank lines to sign on paper; none once the minutes are signed. */
  signatures: string[];
  /** The signed line, when the minutes are signed. It replaces `signatures`. */
  signedLine: string | null;
}

// ── Dates ───────────────────────────────────────────────────────────────────

function zone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "America/New_York";
  }
}

const fmt = (iso: string, timeZone: string, opts: Intl.DateTimeFormatOptions): string | null => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Intl.DateTimeFormat("en-US", { timeZone: zone(timeZone), ...opts }).format(new Date(t)) : null;
};

const dayKey = (iso: string, timeZone: string) => fmt(iso, timeZone, { year: "numeric", month: "numeric", day: "numeric" });

/** "Thursday, January 14, 2027 · 7:00 PM", with the end time when it is the same day. */
export function whenLine(date: string | null | undefined, end: string | null | undefined, timeZone: string): string | null {
  if (!date) return null;
  const day = fmt(date, timeZone, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const time = fmt(date, timeZone, { hour: "numeric", minute: "2-digit" });
  if (!day || !time) return null;
  const endTime = end && dayKey(end, timeZone) === dayKey(date, timeZone) ? fmt(end, timeZone, { hour: "numeric", minute: "2-digit" }) : null;
  return `${day} · ${time}${endTime && endTime !== time ? ` to ${endTime}` : ""}`;
}

/** "Jan 7, 2027". Plain dates (YYYY-MM-DD) are not shifted by the zone. */
export function shortDay(value: string | null | undefined, timeZone: string): string | null {
  if (!value) return null;
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return fmt(plain ? `${value}T12:00:00Z` : value, plain ? "UTC" : timeZone, { month: "short", day: "numeric", year: "numeric" });
}

/** A link without its scheme or trailing slash, as it reads on paper. */
export const displayUrl = (url: string): string => url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");

// ── Colour ──────────────────────────────────────────────────────────────────

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** WCAG contrast ratio of a colour on white. */
export const contrastOnWhite = (rgb: Rgb): number => 1.05 / (luminance(rgb) + 0.05);

/**
 * The accent, darkened until it reads on white (4.5:1, the text threshold).
 * It carries the rule, the callout headers (white text on it) and the section
 * titles, so one colour that passes on white passes everywhere.
 */
export function accentOnWhite(rgb: Rgb): Rgb {
  let out: Rgb = [...rgb];
  for (let i = 0; i < 40 && contrastOnWhite(out) < 4.5; i++) {
    out = [Math.round(out[0] * 0.92), Math.round(out[1] * 0.92), Math.round(out[2] * 0.92)];
  }
  return out;
}

/** The accent mixed toward white, for a callout's tinted box. */
export const tintOf = (rgb: Rgb, amount = 0.08): Rgb => rgb.map((c) => Math.round(255 - (255 - c) * amount)) as Rgb;

// ── Rows ────────────────────────────────────────────────────────────────────

const blankItem = (i: ItemBlock): boolean => !i.text && !i.presenter && !i.minutes && !i.note && i.children.length === 0;

/** Blank leaf items and untitled sections are the editor's empty lines; they are not drawn or numbered. */
function drawable(blocks: readonly PaperBlock[]): PaperBlock[] {
  const prune = (i: ItemBlock): ItemBlock => ({ ...i, children: i.children.map(prune).filter((c) => !blankItem(c)) });
  return blocks
    .map((b) => (b.type === "item" ? prune(b) : b))
    .filter((b) => !(b.type === "item" && blankItem(b)) && !(b.type === "section" && !b.title) && !(b.type === "paragraph" && !b.text));
}

const detailOf = (i: ItemBlock) => [i.presenter, i.minutes ? `${i.minutes} min` : ""].filter(Boolean).join(" · ");

function calloutRow(c: CalloutBlock): PdfRow | null {
  const title = c.title ?? null;
  if (c.kind === "note") return c.text ? { kind: "box", title, text: c.text } : null;
  if (c.kind === "decisions") {
    const rows = c.rows.filter((r) => r.decision || r.movedBy || r.seconded || r.result);
    if (!rows.length) return null;
    return {
      kind: "table",
      title: title ?? "Decisions",
      columns: DECISION_COLUMNS,
      rows: rows.map((r) => [r.decision, r.movedBy, r.seconded, resultText(r)]),
    };
  }
  if (c.kind === "actions") {
    const rows = c.rows.filter((r) => r.action || r.owner || r.due);
    if (!rows.length) return null;
    return {
      kind: "table",
      title: title ?? "Action items",
      columns: [
        { label: "Action", weight: 4 },
        { label: "Owner", weight: 2 },
        { label: "Due", weight: 1.4 },
      ],
      rows: rows.map((r) => [r.action, r.owner, r.due]),
    };
  }
  const rows = c.rows.filter((r) => r.label || r.value);
  if (!rows.length) return null;
  return {
    kind: "table",
    title: title ?? "Key figures",
    columns: [
      { label: "Item", weight: 3 },
      { label: "Value", weight: 2, bold: true },
    ],
    rows: rows.map((r) => [r.label, r.value]),
  };
}

const DECISION_COLUMNS: TableColumn[] = [
  { label: "Decision", weight: 4.2 },
  { label: "Moved by", weight: 1.6 },
  { label: "Seconded", weight: 1.6 },
  { label: "Result", weight: 1.7, bold: true },
];

function attendanceRow(attendees: readonly PaperLayoutAttendee[], quorum: string | null): PdfRow | null {
  const present: string[] = [];
  const absent: string[] = [];
  for (const a of attendees) {
    const name = a.name.trim();
    if (!name) continue;
    const label = (extra = "") => [name, [a.role?.trim(), extra].filter(Boolean).join(", ")].filter(Boolean).join(", ");
    if (a.attendance === "absent") absent.push(label());
    else if (a.attendance === "excused") absent.push(label("excused"));
    else if (a.attendance === "proxy") present.push(label("by proxy"));
    else present.push(label());
  }
  return present.length || absent.length || quorum ? { kind: "attendance", present, absent, quorum } : null;
}

/** The section headings and a first row travel together; items travel with their children. */
function grouped(blocks: readonly PaperBlock[]): PdfGroup[] {
  const groups: PdfGroup[] = [];
  let lead: PdfRow[] = [];
  const push = (keep: boolean, rows: PdfRow[]) => {
    groups.push({ keep, rows: [...lead, ...rows] });
    lead = [];
  };
  const flat = paperRows(blocks);
  let i = 0;
  while (i < flat.length) {
    const row = flat[i]!;
    const b = row.block;
    if (b.type === "section") {
      lead.push({ kind: "section", title: b.title });
      i++;
    } else if (b.type === "item") {
      // A top-level item and every row nested under it, up to the next depth-0 row.
      const rows: PdfRow[] = [];
      do {
        const r = flat[i]!;
        const it = r.block as ItemBlock;
        rows.push({ kind: "item", depth: r.depth, label: r.label, text: it.text, detail: detailOf(it), note: it.note ?? "" });
        i++;
      } while (i < flat.length && flat[i]!.depth > 0);
      push(true, rows);
    } else if (b.type === "paragraph") {
      push(false, [{ kind: "paragraph", text: b.text }]);
      i++;
    } else {
      const c = calloutRow(b);
      if (c) push(true, [c]);
      i++;
    }
  }
  if (lead.length) groups.push({ keep: false, rows: lead });
  return groups;
}

// ── The layout ──────────────────────────────────────────────────────────────

export function meetingPaperLayout(input: PaperLayoutInput): PaperLayout {
  const { kind, status, meeting } = input;
  const tz = input.timeZone;
  const blocks = drawable(input.blocks);
  const minutes = kind === "minutes";
  const title = meeting.title?.trim() || "Meeting";
  const kindLabel = minutes ? "MINUTES" : "AGENDA";

  const groups: PdfGroup[] = [];
  if (minutes) {
    const attendance = attendanceRow(input.attendees, quorumText(input.quorum));
    if (attendance) groups.push({ keep: true, rows: [attendance] });
    const glance = gatherDecisions(blocks);
    if (glance.length) {
      groups.push({
        keep: true,
        rows: [{ kind: "table", title: "Decisions at a glance", columns: DECISION_COLUMNS, rows: glance.map((d) => [d.decision, d.movedBy, d.seconded, resultText(d)]) }],
      });
    }
  }
  groups.push(...grouped(blocks));

  const posted = shortDay(input.postedAt, tz);
  const revised = shortDay(input.revisedAt, tz);
  const approved = shortDay(input.approvedAt, tz);
  const stamp = input.preview || status === "draft" ? "Draft preview, not posted" : [posted && `Posted ${posted}`, revised && `Revised ${revised}`, minutes && status === "approved" && approved && `Approved ${approved}`].filter(Boolean).join(" · ");

  const joinUrl = meeting.virtual_url?.trim() || null;
  const signedLine = minutes && status === "approved" && input.signature?.line ? input.signature.line : null;
  return {
    kind,
    kindLabel,
    community: input.community,
    title,
    when: whenLine(meeting.meeting_date, meeting.end_date, tz),
    where: meeting.location?.trim() || null,
    join: joinUrl ? `Join by video: ${displayUrl(joinUrl)}` : null,
    joinUrl: joinUrl && /^https?:\/\//i.test(joinUrl) ? joinUrl : null,
    draftLine: minutes && status !== "approved" ? "DRAFT — NOT YET APPROVED" : null,
    footer: [input.community, stamp].filter(Boolean).join(" · "),
    running: `${title} · ${minutes ? "Minutes" : "Agenda"}`,
    groups,
    signatures: minutes && !signedLine && input.signatures !== false ? ["Secretary", "Date"] : [],
    signedLine,
  };
}

/** An attendee row as the meetings read returns it. */
export function attendeesFromRows(rows: unknown): PaperLayoutAttendee[] {
  if (!Array.isArray(rows)) return [];
  const out: PaperLayoutAttendee[] = [];
  for (const r of rows as Array<Record<string, any>>) {
    const m = r?.hoa_member;
    const name = m && typeof m === "object" ? [m.first_name, m.last_name].filter(Boolean).join(" ") : "";
    if (!name) continue;
    const a = r.attendance;
    out.push({ name, attendance: a === "present" || a === "absent" || a === "excused" || a === "proxy" ? a : null, role: attendeeRole(r.role_at_meeting) });
  }
  return out;
}
