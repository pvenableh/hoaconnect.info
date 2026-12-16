/**
 * The voicemail's words, in each of its places (docs/spec-phone-line.md §14.8):
 * the bell and push, the email's content partial (`voicemail.mjml`) and its
 * plain-text twin. Pure, and split from `phone-notify.ts` so the email preview
 * can build the same email without loading the phone code.
 *
 * Every value that came from outside (the transcript above all, but also the
 * caller's number and the choice's label) is escaped here, once; the partial
 * filler inserts values as they are. The transcript text is never logged.
 */
import { formatPhone } from "#core/shared/phone/numbers";
import type { NotifyEmail } from "./notify";
import type { PartialVars } from "./email-partials";
import voicemailMjml from "../emails/voicemail.mjml";

export const VOICEMAIL_EMAIL_PARTIAL = "voicemail";
export const BELL_EXCERPT_CHARS = 140;
export const NO_TRANSCRIPT_BELL = "Listen to the message.";
export const NO_TRANSCRIPT_EMAIL = "We couldn't write this one out. You can still listen to it.";
export const TRANSCRIPT_NOTE = "Written out by a computer, so some words may be wrong.";

export const esc = (s: string | null | undefined): string =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The transcript as plain text: control characters out, line breaks kept as `\n`, trimmed. */
export function cleanTranscript(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .trim();
}

export interface VoicemailFacts {
  /** The community's name. */
  community: string;
  /** Caller's number as Twilio sent it. */
  from: string | null | undefined;
  /** When the call came in. */
  at: Date;
  /** The community's own zone, so "When" reads on the wall clock the board lives by. */
  timeZone: string;
  /** Seconds. */
  seconds: number | null | undefined;
  /** The choice the caller pressed, as it read at the time; null when none. */
  label: string | null | undefined;
  /** The message went to one person (the intro says whom it was for). */
  forPerson: boolean;
  /** The transcript, or null when there is none (pending at the sweep, or failed). */
  transcript: string | null | undefined;
  /** The call's id, for the button and the bell. */
  callId: string;
}

export const voicemailSubject = (from: string | null | undefined): string => `Voicemail from ${formatPhone(from ?? "")}`;

/** "0:42". */
export function lengthText(seconds: number | null | undefined): string {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}

/** "Jan 5, 2:30 PM EST" on the community's clock. */
export function whenText(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(at);
  } catch {
    return at.toISOString();
  }
}

/** The bell and push: the first 140 characters of the transcript, or a plain invitation to listen. Plain text, one line. */
export function bellExcerpt(transcript: string | null | undefined): string {
  const t = cleanTranscript(transcript).replace(/\s+/g, " ");
  if (!t) return NO_TRANSCRIPT_BELL;
  return t.length > BELL_EXCERPT_CHARS ? `${t.slice(0, BELL_EXCERPT_CHARS - 1).trimEnd()}…` : t;
}

const row = (label: string, value: string) =>
  `<tr>
              <td style="padding:6px 0;color:#6b7280;">${esc(label)}</td>
              <td style="padding:6px 0;text-align:right;">${esc(value)}</td>
            </tr>`;

/** The email twin of one voicemail, ready for `notifyUsers`. */
export function voicemailEmail(f: VoicemailFacts): NotifyEmail {
  const transcript = cleanTranscript(f.transcript);
  const label = (f.label ?? "").trim();
  const forWhom = label || "The board";
  const intro = f.forPerson && label ? `Someone called ${f.community} and asked for ${label}.` : `Someone left a message on the ${f.community} phone line.`;
  const heading = "You have a voicemail";
  const facts = [
    ["From", formatPhone(f.from ?? "")],
    ["When", whenText(f.at, f.timeZone)],
    ["Length", lengthText(f.seconds)],
    ["For", forWhom],
  ] as const;

  const vars: PartialVars = {
    heading: esc(heading),
    intro: esc(intro),
    factRows: facts.map(([k, v]) => row(k, v)).join("\n            "),
    transcript: esc(transcript).replace(/\n/g, "<br />"),
    transcriptHeading: "What they said",
    transcriptNote: TRANSCRIPT_NOTE,
    noTranscript: NO_TRANSCRIPT_EMAIL,
  };
  // The text part and preheader: the same words, in plain paragraphs.
  const bodyHtml = [
    `<p>${esc(intro)}</p>`,
    ...facts.map(([k, v]) => `<p>${esc(k)}: ${esc(v)}</p>`),
    transcript ? `<p>What they said: ${esc(transcript).replace(/\n/g, "<br />")}</p><p>${esc(TRANSCRIPT_NOTE)}</p>` : `<p>${esc(NO_TRANSCRIPT_EMAIL)}</p>`,
  ].join("");

  return {
    heading,
    subject: voicemailSubject(f.from),
    bodyHtml,
    cta: { label: "Listen", path: voicemailPath(f.callId) },
    emailType: "notice",
    badgeLabel: "Voicemail",
    contentPartial: { name: VOICEMAIL_EMAIL_PARTIAL, source: voicemailMjml, vars },
  };
}

/** Where the button, the bell and the push open: the voicemail page with this message. */
export const voicemailPath = (callId: string): string => `/voicemail?call=${encodeURIComponent(callId)}`;

/** A believable voicemail for the email preview: a person's message, with a transcript. */
export function sampleVoicemail(community = "Your community"): VoicemailFacts {
  return {
    community,
    from: "+15555550123",
    at: new Date("2026-11-03T19:42:00Z"),
    timeZone: "America/New_York",
    seconds: 42,
    label: "The board president",
    forPerson: true,
    transcript: "Hi, this is Dana in 4B. The hallway light on the second floor has been out since Friday. Could someone take a look? Thanks.",
    callId: "sample",
  };
}
