/**
 * An outbound proposal read as a letter (docs/plan-ai-companion.md §1, Letter
 * card). PURE: no Vue, no Directus.
 *
 * Only what the proposal's own payload holds is shown: who it is for (the
 * audience the executor really writes), the subject or title, and the body. No
 * recipient count, no names and no sign-off are made up. A sign-off appears
 * only if the body has one.
 *
 * Nothing here sends anything. Approving makes a draft; a person sends or
 * publishes it. `draftNote` says so in plain words, per kind.
 *
 * The body is text from a model or from a stored rich-text field, so it is run
 * through `sanitizeRichText` before it is read, and the card draws the result
 * as text, never as HTML.
 */
import { sanitizeRichText } from "../rich-text";

export const LETTER_ACTION_TYPES = ["send_email", "post_announcement", "notify_board"] as const;
export type LetterActionType = (typeof LETTER_ACTION_TYPES)[number];

export const isLetterType = (t: string | null | undefined): t is LetterActionType =>
  !!t && (LETTER_ACTION_TYPES as readonly string[]).includes(t);

export interface Letter {
  kind: LetterActionType;
  /** "To" for an email or a board note, "For" for an announcement. */
  toLabel: "To" | "For";
  to: string;
  /** "Subject" for an email or a board note, "Title" for an announcement. */
  subjectLabel: "Subject" | "Title";
  subject: string;
  /** The body, one entry per paragraph; line breaks inside a paragraph are kept. */
  paragraphs: string[];
  /** Exactly what Copy puts on the clipboard. */
  text: string;
  /** One sentence: approving only makes a draft, and who finishes it. */
  draftNote: string;
}

const AUDIENCE: Record<string, string> = { all: "All members", owners: "Owners", tenants: "Tenants" };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });

/**
 * A body as paragraphs of plain text. Sanitized first, so a script or an
 * attribute never gets as far as the words; then tags are turned into the
 * breaks they mean. A link keeps its address in brackets, since plain text has
 * nowhere else to put it.
 */
export function bodyParagraphs(input: string | null | undefined): string[] {
  const clean = sanitizeRichText(typeof input === "string" ? input : "");
  if (!clean) return [];
  const spaced = clean
    .replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
      const label = inner.replace(/<[^>]*>/g, "").trim();
      const url = decode(href);
      if (!/^(https?:|mailto:|tel:)/i.test(url)) return label;
      const bare = url.replace(/^(mailto:|tel:)/i, "");
      return !label || label === url || label === bare ? bare : `${label} (${bare})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n\n• ")
    .replace(/<\/(p|div|h[1-6]|ul|ol|li|blockquote|pre|tr|table)>/gi, "\n\n")
    .replace(/<(p|div|h[1-6]|ul|ol|blockquote|pre|table)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "");
  return decode(spaced)
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split("\n")
        .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean);
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

interface LetterSource {
  action_type?: string | null;
  payload?: Record<string, any> | null;
  preview?: Record<string, any> | null;
}

/**
 * A proposal as a letter, or null for anything that is not outbound. The
 * payload is the source (it holds the whole body); the preview, which clips
 * long text, is only the fallback for a row that has no payload.
 */
export function letterFor(action: LetterSource | null | undefined): Letter | null {
  const kind = action?.action_type;
  if (!isLetterType(kind)) return null;
  const p = action?.payload && Object.keys(action.payload).length ? action.payload : null;
  const v = action?.preview ?? {};

  let to: string;
  let subject: string;
  let body: string;
  let draftNote: string;
  let toLabel: Letter["toLabel"] = "To";
  let subjectLabel: Letter["subjectLabel"] = "Subject";

  if (kind === "send_email") {
    // The executor writes the audience as given when it is one of three, else "all".
    const raw = str(p ? p.audience : v.audience).toLowerCase();
    to = AUDIENCE[raw] ?? AUDIENCE.all!;
    subject = str(p ? p.subject : v.subject);
    body = p ? p.body_html : v.bodyHtml;
    draftNote = "Approving only saves this as a draft email. Nothing is sent until a person sends it.";
  } else if (kind === "post_announcement") {
    toLabel = "For";
    subjectLabel = "Title";
    to = "A community announcement";
    subject = str(p ? p.title : v.title);
    body = p ? p.content : v.content;
    draftNote = "Approving only saves this as a draft announcement. Nothing is published until a person publishes it.";
  } else {
    to = "Board members";
    subject = str(p ? p.subject : v.subject);
    body = p ? p.body : v.body;
    draftNote = "Approving only saves this as a draft for the board. Nothing goes out until a person publishes it.";
  }

  const paragraphs = bodyParagraphs(body);
  const head = subject ? `${subjectLabel}: ${subject}` : "";
  const text = [head, ...paragraphs].filter(Boolean).join("\n\n");
  return { kind, toLabel, to, subjectLabel, subject, paragraphs, text, draftNote };
}
