/**
 * usePhoneLine — the client side of /api/org/phone (docs/spec-phone-line.md
 * §10.2) and the plain-words helpers the phone line's screens share (§14).
 *
 * One request per function, answering what the route answers; a refusal is the
 * route's own sentence, which `failureReason(e, fallback)` shows. The words a
 * screen speaks (what a menu row says, what a call row says, a date) are pure
 * functions here, so the screens and their tests read the same text.
 */
import type { PhoneCall, PhoneEntry, PhoneState } from "#core/shared/phone/types";
import type { VoiceKey } from "#core/shared/phone/voices";

export type PhoneAddonName = "phone_line" | "phone_voice";
export type PhoneNumberOption = { number: string; label: string; place: string };
export type PhoneEntryBody = {
  key?: number;
  label?: string;
  active?: boolean;
  target?: { kind: "board_seat"; title: string } | { kind: "member"; memberId: string } | { kind: "number"; number: string } | { kind: "voicemail" };
};
export type PhoneLinePatch = Partial<{
  greeting: string | null;
  afterHours: string | null;
  quiet: { enabled: boolean; start: string | null; end: string | null };
  showOnSite: boolean;
  voice: VoiceKey;
}>;

export const usePhoneLine = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const orgId = () => selectedOrgId.value || undefined;
  const base = "/api/org/phone";

  const state = () => $fetch<PhoneState>(base, { query: { orgId: orgId() } });
  const setAddon = (addon: PhoneAddonName, enabled: boolean) =>
    $fetch<{ addon: PhoneAddonName; enabled: boolean; addons: PhoneState["addons"]; held: string | null }>(`${base}/addon`, {
      method: "POST",
      body: { orgId: orgId(), addon, enabled },
    });
  const numbers = (areaCode: string) => $fetch<{ numbers: PhoneNumberOption[] }>(`${base}/numbers`, { query: { orgId: orgId(), areaCode } });
  const buy = (number: string) => $fetch<PhoneState>(`${base}/line`, { method: "POST", body: { orgId: orgId(), number } });
  const patchLine = (patch: PhoneLinePatch) => $fetch<PhoneState>(`${base}/line`, { method: "PATCH", body: { orgId: orgId(), ...patch } });
  /** `confirm` is the full number (E.164). */
  const release = (confirm: string) => $fetch<PhoneState>(`${base}/line`, { method: "DELETE", query: { orgId: orgId(), confirm } });
  const addEntry = (body: PhoneEntryBody) => $fetch<{ entries: PhoneEntry[] }>(`${base}/entries`, { method: "POST", body: { orgId: orgId(), ...body } });
  const updateEntry = (id: string, body: PhoneEntryBody) =>
    $fetch<{ entries: PhoneEntry[] }>(`${base}/entries/${encodeURIComponent(id)}`, { method: "PATCH", body: { orgId: orgId(), ...body } });
  const removeEntry = (id: string) =>
    $fetch<{ entries: PhoneEntry[] }>(`${base}/entries/${encodeURIComponent(id)}`, { method: "DELETE", query: { orgId: orgId() } });
  const calls = (page: number, show: "all" | "voicemail") => $fetch<{ calls: PhoneCall[]; more: boolean }>(`${base}/calls`, { query: { orgId: orgId(), page, show } });
  const voicemails = (page: number) => $fetch<{ calls: PhoneCall[]; more: boolean }>(`${base}/voicemails`, { query: { orgId: orgId(), page } });
  const heard = (id: string) => $fetch<{ heardAt: string }>(`${base}/calls/${encodeURIComponent(id)}/heard`, { method: "POST", body: { orgId: orgId() } });
  /** The audio address; the browser's player fetches it with the sign-in cookie and seeks with `Range`. */
  const recordingUrl = (id: string) => `${base}/calls/${encodeURIComponent(id)}/recording?orgId=${encodeURIComponent(orgId() ?? "")}`;
  const preview = (voice: VoiceKey) => $fetch<Blob>(`${base}/voice-preview`, { method: "POST", body: { orgId: orgId(), voice }, responseType: "blob" });
  const renderVoice = () => $fetch<PhoneState>(`${base}/voice-render`, { method: "POST", body: { orgId: orgId() } });

  return { state, setAddon, numbers, buy, patchLine, release, addEntry, updateEntry, removeEntry, calls, voicemails, heard, recordingUrl, preview, renderVoice };
};

// ---- Which screen (§14.2) ---------------------------------------------------

export type PhoneScreen =
  | "loading"
  | "failed"
  | "off_new"
  | "off_demo"
  | "off_held"
  | "off_gone"
  | "not_ready"
  | "no_number"
  | "pending"
  | "suspended"
  | "released"
  | "active";

/** Exactly one screen for what the server said. `null` state with `failed` false is still loading. */
export function phoneScreen(state: PhoneState | null, failed: boolean): PhoneScreen {
  if (!state) return failed ? "failed" : "loading";
  const line = state.line;
  if (!state.addons.phone_line) {
    if (line?.state === "suspended") return "off_held";
    if (line?.state === "released") return "off_gone";
    return state.demo ? "off_demo" : "off_new";
  }
  if (!state.configured) return "not_ready";
  if (!line) return "no_number";
  switch (line.state) {
    case "pending":
      return "pending";
    case "suspended":
      return "suspended";
    case "released":
      return "released";
    default:
      return "active";
  }
}

// ---- Words (§3, §14) --------------------------------------------------------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-01-15" or a full ISO stamp to "January 15"; no time zone shift. */
export function dayWords(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : "";
}

/** "2026-12" to "January 1": the day the count starts over. */
export function nextFirstWords(month: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(month ?? "");
  if (!m) return "the 1st";
  return `${MONTHS[Number(m[2]) % 12]} 1`;
}

/** The seat as people say it: "vice_president" to "vice president". */
export const seatWords = (title: string): string => title.replace(/_/g, " ");

/** The words for the community's time zone: "America/New_York" to "Eastern". */
export function zoneWords(timeZone: string): string {
  try {
    const long = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
    return long.replace(/ (Standard |Daylight )?Time$/, "") || timeZone;
  } catch {
    return timeZone;
  }
}

/** A "Callers hear" line for a label (§14.5): "For the board president, press 1." */
export const callersHear = (label: string): string => `For ${label.trim() || "…"}, press 1.`;

/** The label a seat starts with. */
export const seatLabel = (title: string): string => `the board ${seatWords(title)}`;

export interface MenuLine {
  /** "info" is a plain line; "warn" is a warning. */
  tone: "info" | "warn";
  text: string;
  /** A fix offered with the line. */
  action?: "add_number";
}

/** What a menu row says under its label (§14.5). */
export function menuLine(entry: PhoneEntry): MenuLine {
  const name = entry.who ?? "this person";
  if (!entry.active) return { tone: "info", text: "Callers don't hear this choice." };
  const t = entry.target;
  switch (entry.reach) {
    case "ok":
      if (t.kind === "board_seat") return { tone: "info", text: `Rings ${name}, current ${seatWords(t.title)}` };
      if (t.kind === "number") return { tone: "info", text: `Rings ${t.number.startsWith("+1") && t.number.length === 12 ? `(${t.number.slice(2, 5)}) ${t.number.slice(5, 8)}-${t.number.slice(8)}` : t.number}` };
      return { tone: "info", text: `Rings ${name}` };
    case "voicemail":
      return { tone: "info", text: "Takes a message for the admins" };
    case "vacant":
      return { tone: "warn", text: `Nobody is ${t.kind === "board_seat" ? seatWords(t.title) : "in this seat"} right now. Callers go to voicemail.` };
    case "no_phone":
      return { tone: "warn", text: `${name} has no phone number on file. Callers go to voicemail.`, action: "add_number" };
    case "bad_number":
      return t.kind === "number"
        ? { tone: "warn", text: "We can't call this number. Callers go to voicemail." }
        : { tone: "warn", text: `We can't call the number on file for ${name}. Callers go to voicemail.` };
    case "inactive":
      return { tone: "warn", text: "This person is no longer an active member. Callers go to voicemail." };
    case "no_account":
      return { tone: "warn", text: `${name} hasn't signed in to HOA Connect. Messages go to the admins.` };
    default:
      return { tone: "info", text: "" };
  }
}

/** "0:42" */
export function clock(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(seconds ?? 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "4 min" for an answered call (at least 1). */
export const minutesWords = (seconds: number | null | undefined): string => `${Math.max(1, Math.round((seconds ?? 0) / 60))} min`;

/** The line under a caller in the call list (§14.9). */
export function callLine(call: PhoneCall): string {
  switch (call.outcome) {
    case "answered":
      return ["Answered", call.label, call.duration !== null ? minutesWords(call.duration) : null].filter(Boolean).join(" · ");
    case "missed":
      return call.label ? `Missed · ${call.label}` : "Missed";
    case "voicemail":
      return `Voicemail · ${clock(call.voicemail?.duration ?? call.duration)}`;
    case "blocked":
      return "Missed · monthly limit reached";
  }
}

/** For a voicemail this viewer may not hear: "For Ana Ruiz. Only they can hear it." */
export function notYoursLine(call: PhoneCall): string | null {
  if (!call.voicemail || call.voicemail.message !== null) return null;
  return call.voicemail.forName ? `For ${call.voicemail.forName}. Only they can hear it.` : "Only the person it was left for can hear it.";
}
