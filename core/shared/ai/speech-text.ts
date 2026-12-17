/**
 * What a voice should say for an assistant reply (docs/plan-ai-companion.md §3.8).
 *
 * A reply is markdown with [Title §section] citation tokens, links and money
 * figures. `speechSynthesis` reads whatever it is given, asterisks and all, so
 * the reply goes through `speechText` first. Pure, no browser needed.
 */

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function sayDate(year: string, month: string, day: string): string | null {
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${MONTHS[m - 1]} ${d}, ${year}`;
}

function sayMoney(whole: string, cents?: string): string {
  const dollars = Number(whole.replace(/,/g, ""));
  const unit = dollars === 1 ? "dollar" : "dollars";
  const c = cents ? Number(cents) : 0;
  if (!c) return `${whole} ${unit}`;
  return `${whole} ${unit} and ${c} ${c === 1 ? "cent" : "cents"}`;
}

/** The reply as words: no markdown, no citation tokens, no links; money and dates spelled out. */
export function speechText(markdown: string): string {
  if (!markdown) return "";
  let s = String(markdown);

  // Fenced code is dropped (nobody wants it read out); inline code keeps its text.
  s = s.replace(/```[\s\S]*?(```|$)/g, "\n");
  s = s.replace(/`([^`]*)`/g, "$1");

  // A link is its words; an image is its alt text; a bare address is noise.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/<?(https?:\/\/|www\.)[^\s<>)]+>?/g, "");
  // [Title §section] source tokens: the same test the panel uses to draw them as chips.
  s = s.replace(/\[([^\]\n]{2,90})\]/g, (all, inner: string) => (/[A-Za-z]/.test(inner) ? "" : all));

  // Line markers: headings, quotes, list bullets and numbers, rules, table pipes.
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  s = s.replace(/^\s{0,3}>\s?/gm, "");
  s = s.replace(/^\s*([-*+•]|\d+[.)])\s+/gm, "");
  s = s.replace(/^\s*([-*_]\s*){3,}$/gm, "");
  s = s.replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, "");
  s = s.replace(/[ \t]*\|[ \t]*/g, ", ").replace(/^, |, $/gm, "");

  // Emphasis. Underscores only at word edges, so due_date survives.
  s = s.replace(/(\*\*|__)(.+?)\1/g, "$2");
  s = s.replace(/\*(\S(?:.*?\S)?)\*/g, "$1");
  s = s.replace(/(^|\W)_(\S(?:.*?\S)?)_(?=\W|$)/g, "$1$2");
  s = s.replace(/~~(.+?)~~/g, "$1");
  s = s.replace(/[*_]{2,}/g, "");

  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

  // Money: $1,250.50 → "1,250 dollars and 50 cents".
  s = s.replace(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/g, (_all, whole: string, cents?: string) => sayMoney(whole, cents));
  // Dates: 2026-12-15 and 12/15/2026 → "December 15, 2026".
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, y: string, m: string, d: string) => sayDate(y, m, d) ?? all);
  s = s.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (all, m: string, d: string, y: string) => sayDate(y, m, d) ?? all);
  s = s.replace(/§\s*/g, "section ").replace(/(\d)\s*%/g, "$1 percent").replace(/\s&\s/g, " and ");
  // Emoji are read as their names, which is never wanted.
  s = s.replace(/[\p{Extended_Pictographic}️]/gu, "");

  // One sentence per line, so a list reads as a list and not one run-on.
  return s
    .split("\n")
    .map((line) => line.replace(/\s{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .map((line) => (/[.!?:;,…]["'”’)\]]*$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Pieces short enough to speak one at a time. Some browsers (Chrome's online
 * voices) go silent part way through a long utterance, so a reply is spoken as
 * a chain of sentences packed up to `max` characters.
 */
export function speechChunks(text: string, max = 200): string[] {
  const out: string[] = [];
  let cur = "";
  const push = (piece: string) => {
    if (cur && cur.length + 1 + piece.length > max) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${piece}` : piece;
  };
  for (const sentence of text.split(/(?<=[.!?…])\s+/).filter(Boolean)) {
    if (sentence.length <= max) {
      push(sentence);
      continue;
    }
    // A sentence longer than `max`: split at commas, then at spaces.
    for (const part of sentence.split(/(?<=[,;:])\s+/)) {
      if (part.length <= max) {
        push(part);
        continue;
      }
      let rest = part;
      while (rest.length > max) {
        const at = rest.lastIndexOf(" ", max);
        const cut = at > 0 ? at : max;
        push(rest.slice(0, cut));
        rest = rest.slice(cut).trim();
      }
      if (rest) push(rest);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Plain words for a dictation that did not work, from the recogniser's error
 * code. Null when there is nothing to say (the person stopped it themselves).
 */
export function dictationMessage(code: string | null): string | null {
  switch (code) {
    case null:
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "The microphone is turned off for this site. Allow it in your browser's settings to dictate.";
    case "no-speech":
      return "Didn't hear anything. Try again, a little closer to the microphone.";
    case "audio-capture":
      return "No microphone was found.";
    case "network":
      return "Dictation needs a connection to your browser's speech service. Check your connection and try again.";
    default:
      return "Dictation didn't work. You can still type your question.";
  }
}

/** Add dictated words to what is already typed, with one space between. */
export function appendDictated(typed: string, heard: string): string {
  const add = heard.trim();
  if (!add) return typed;
  const base = typed.replace(/\s+$/, "");
  return base ? `${base} ${add}` : add;
}
