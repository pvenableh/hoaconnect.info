/**
 * Every spoken line and every TwiML document of the phone line
 * (docs/spec-phone-line.md §5, §6). Writes the XML itself: it must not import
 * `twilio`, because shared code reaches the browser. Pure.
 *
 * `P(key)` in the spec is a `Speech`: `{ say }` in the standard voice, or
 * `{ play }` with a signed audio address when the custom voice has that prompt
 * (decided by `speak` on the server). `S(text)` is always `say(...)`.
 */
import {
  MAX_CALL_SECONDS,
  MENU_WAIT_SECONDS,
  RING_SECONDS,
  SCREEN_WAIT_SECONDS,
  VOICEMAIL_MAX_SECONDS,
} from "./limits";

export const STANDARD_VOICE = { voice: "Polly.Joanna-Neural", language: "en-US" } as const;

export type Speech = { say: string } | { play: string };

// ---- Words -----------------------------------------------------------------

/** The fixed lines (§5, first table). `greeting`, `after_hours` and `entry:<id>` have text of their own. */
export const PROMPTS = {
  menu_stay: "Or stay on the line to leave a message for the board.",
  wrong_key: "That isn't one of the choices.",
  connecting: "Please hold while we connect your call.",
  no_answer: "No one is available to take your call. Please leave a message after the tone.",
  leave_message: "Please leave a message after the tone. When you're done, hang up or press pound.",
  blocked: "No one can take calls right now. Please leave a message after the tone.",
  saved: "Thank you. Your message has been saved. Goodbye.",
  no_message: "We didn't get a message. Goodbye.",
} as const;

export type FixedPromptKey = keyof typeof PROMPTS;

/** Always in the standard voice, never rendered (§5, second table). */
export const STANDARD_ONLY = {
  not_taking_calls: "This number is not taking calls right now. Goodbye.",
  not_in_service: "This number is not in service. Goodbye.",
  failure: "Sorry, something went wrong. Please call again in a few minutes. Goodbye.",
} as const;

export function defaultGreeting(community: string): string {
  return `Thank you for calling ${community}.`;
}

export const DEFAULT_AFTER_HOURS =
  "Our phone line is closed right now. Please leave a message after the tone, and someone will get back to you.";

export function entryPromptText(label: string, key: number): string {
  return `For ${label}, press ${key}.`;
}

export function entryPromptKey(entryId: string): string {
  return `entry:${entryId}`;
}

export function screenText(label: string, community: string): string {
  return `A call for ${label}, from the ${community} phone line. Press 1 to take it.`;
}

/** The text of every renderable prompt, by prompt key: what `audio.items` is checked against (§13.2). */
export function promptTexts(input: {
  community: string;
  greeting?: string | null;
  afterHours?: string | null;
  entries: ReadonlyArray<{ id: string; key: number; label: string }>;
}): Record<string, string> {
  const out: Record<string, string> = {
    greeting: input.greeting?.trim() || defaultGreeting(input.community),
    after_hours: input.afterHours?.trim() || DEFAULT_AFTER_HOURS,
  };
  for (const e of input.entries) out[entryPromptKey(e.id)] = entryPromptText(e.label, e.key);
  for (const k of Object.keys(PROMPTS) as FixedPromptKey[]) out[k] = PROMPTS[k];
  return out;
}

// ---- XML -------------------------------------------------------------------

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

/** Escape for text and attribute values, and drop control characters and code points XML forbids. */
export function escapeXml(value: string): string {
  return String(value)
    .replace(/[\t\n\r]+/g, " ")
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001F\u007F-\u009F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** `<Say>` in the standard voice. */
export function say(text: string): string {
  return `<Say voice="${STANDARD_VOICE.voice}" language="${STANDARD_VOICE.language}">${escapeXml(text)}</Say>`;
}

export function speechXml(speech: Speech): string {
  return "play" in speech ? `<Play>${escapeXml(speech.play)}</Play>` : say(speech.say);
}

/** An absolute address inside TwiML: `base` + `path` + query, values encoded, `&` written as `&amp;`. */
export function twilioUrl(base: string, path: string, params: Record<string, string | number | null | undefined> = {}): string {
  const query = Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return escapeXml(`${base.replace(/\/+$/, "")}/${path}${query ? `?${query}` : ""}`);
}

function doc(lines: string[]): string {
  return `${XML_HEAD}\n<Response>${lines.length ? `\n${lines.map((l) => `  ${l}`).join("\n")}\n` : ""}</Response>`;
}

const indent = (lines: string[], by = 1) => lines.map((l) => `${"  ".repeat(by)}${l}`);

interface Base {
  /** `https://{app}/api/twilio` */
  base: string;
  /** `phone_lines` id */
  lineId: string;
}

// ---- Documents -------------------------------------------------------------

/** `<Response/>`: also what a refused signature gets, and what connects the two legs after "press 1". */
export function emptyResponse(): string {
  return `${XML_HEAD}<Response/>`;
}

export function hangupDoc(): string {
  return doc(["<Hangup/>"]);
}

/** Standard-voice line, then hang up. */
export function sayHangupDoc(text: string): string {
  return doc([say(text), "<Hangup/>"]);
}

export const notTakingCallsDoc = (): string => sayHangupDoc(STANDARD_ONLY.not_taking_calls);
export const notInServiceDoc = (): string => sayHangupDoc(STANDARD_ONLY.not_in_service);
export const failureDoc = (): string => sayHangupDoc(STANDARD_ONLY.failure);

/** Twice the limit: a busy signal, free to us. */
export function busyDoc(): string {
  return doc(['<Reject reason="busy"/>']);
}

/** `VM(key)`: optional spoken lead-ins (the greeting), the prompt, then the recording. */
export function voicemailDoc(input: Base & { lead?: Speech[]; prompt: Speech }): string {
  const { base, lineId } = input;
  return doc([
    ...(input.lead ?? []).map(speechXml),
    speechXml(input.prompt),
    `<Record maxLength="${VOICEMAIL_MAX_SECONDS}" timeout="5" finishOnKey="#" playBeep="true" trim="trim-silence"`,
    `        action="${twilioUrl(base, "voicemail-complete", { line: lineId })}" method="POST"`,
    `        transcribe="true" transcribeCallback="${twilioUrl(base, "transcription", { line: lineId })}"/>`,
  ]);
}

/** After the recording: the saved line, or "we didn't get a message". */
export function voicemailDoneDoc(prompt: Speech): string {
  return doc([speechXml(prompt), "<Hangup/>"]);
}

/** `MENU(try)` preceded by a lead-in (the greeting, or "That isn't one of the choices."). */
export function menuDoc(input: Base & { tryNo: number; lead: Speech[]; entries: Speech[]; stay: Speech }): string {
  const { base, lineId, tryNo } = input;
  return doc([
    ...input.lead.map(speechXml),
    `<Gather input="dtmf" numDigits="1" timeout="${MENU_WAIT_SECONDS}" finishOnKey=""`,
    `        action="${twilioUrl(base, "handle-key", { line: lineId, try: tryNo })}" method="POST">`,
    ...indent([...input.entries, input.stay].map(speechXml)),
    "</Gather>",
    `<Redirect method="POST">${twilioUrl(base, "handle-key", { line: lineId, try: tryNo, none: 1 })}</Redirect>`,
  ]);
}

/**
 * Forward the call (§6.3). `url` (the "press 1" screen) is present only when
 * `screened`; the status callback only when the call row exists. A screened
 * choice with no call row must not be dialed: answer voicemail instead.
 */
export function dialDoc(
  input: Base & {
    /** `phone_calls` id, or null when the row could not be written. */
    callId: string | null;
    hold: Speech;
    /** The caller's own number, or the line's number when theirs is hidden. */
    callerId: string;
    number: string;
    screened: boolean;
  },
): string {
  const { base, lineId, callId } = input;
  if (input.screened && !callId) throw new Error("A screened choice needs its call row");
  const attrs: string[] = [];
  if (input.screened) {
    attrs.push(`url="${twilioUrl(base, "screen", { line: lineId, call: callId })}" method="POST"`);
  }
  if (callId) {
    attrs.push(
      `statusCallback="${twilioUrl(base, "leg-status", { line: lineId, call: callId })}" statusCallbackMethod="POST"`,
      'statusCallbackEvent="answered completed"',
    );
  }
  const body = `>${escapeXml(input.number)}</Number>`;
  const numberLines = attrs.length
    ? [`<Number ${attrs[0]}`, ...attrs.slice(1).map((a) => `        ${a}`)].map((l, i, all) => (i === all.length - 1 ? l + body : l))
    : [`<Number${body}`];
  return doc([
    speechXml(input.hold),
    `<Dial timeout="${RING_SECONDS}" answerOnBridge="true" timeLimit="${MAX_CALL_SECONDS}" callerId="${escapeXml(input.callerId)}"`,
    `      action="${twilioUrl(base, "dial-complete", { line: lineId })}" method="POST">`,
    ...indent(numberLines),
    "</Dial>",
  ]);
}

/** What the person being rung hears (§6.4); always standard voice. */
export function screenDoc(input: Base & { callId: string; label: string; community: string }): string {
  const line = say(screenText(input.label, input.community));
  return doc([
    `<Gather input="dtmf" numDigits="1" timeout="${SCREEN_WAIT_SECONDS}" finishOnKey=""`,
    `        action="${twilioUrl(input.base, "screen-result", { line: input.lineId, call: input.callId })}" method="POST">`,
    ...indent([line, '<Pause length="1"/>', line]),
    "</Gather>",
    "<Hangup/>",
  ]);
}
