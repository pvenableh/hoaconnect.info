/**
 * Shapes shared by the phone line's pure logic, routes and screens
 * (docs/spec-phone-line.md §10.1). The row shapes are plain declarations of
 * what the logic reads; they do not import the Directus collection types.
 */
import type { VoiceKey } from "./voices";

export type BoardSeat = "president" | "vice_president" | "secretary" | "treasurer";
export const BOARD_SEATS: readonly BoardSeat[] = ["president", "vice_president", "secretary", "treasurer"];

export type LineState = "pending" | "active" | "suspended" | "released";
export type TargetKind = "board_seat" | "member" | "number" | "voicemail";
export type CallOutcome = "answered" | "missed" | "voicemail" | "blocked";
export type VoicemailFor = "person" | "admins";
export type TranscriptionStatus = "pending" | "completed" | "failed";

/** Why a choice does or does not ring (§6.10). */
export type Reach = "ok" | "vacant" | "inactive" | "no_phone" | "bad_number" | "no_account" | "voicemail";

// ---- Row shapes (what the logic reads) -------------------------------------

export interface PhoneEntryRow {
  id: string;
  menu_key: number;
  label: string;
  target_kind: TargetKind;
  board_title?: BoardSeat | null;
  member?: string | null;
  number?: string | null;
  active?: boolean | null;
  date_created?: string | null;
}

export interface BoardTermRow {
  title: string;
  member: string | null;
  status?: string | null;
  term_start?: string | null;
  term_end?: string | null;
}

export interface MemberRow {
  id: string;
  /** Directus user id when the member has a sign-in. */
  user?: string | null;
  status?: string | null;
  phone?: string | null;
}

export interface PhoneCallRow {
  id: string;
  voicemail_for?: VoicemailFor | null;
  board_title?: string | null;
  routed_member?: string | null;
}

export interface PhoneUsageRow {
  usage_month?: string | null;
  usage_usd?: number | string | null;
  alert_sent_month?: string | null;
  blocked_month?: string | null;
  monthly_limit_usd?: number | string | null;
}

export interface QuietHours {
  enabled: boolean;
  start: string | null;
  end: string | null;
}

// ---- What the routes answer (§10.1) ----------------------------------------

export type PhoneEntryTarget =
  | { kind: "board_seat"; title: BoardSeat }
  | { kind: "member"; memberId: string | null }
  | { kind: "number"; number: string }
  | { kind: "voicemail" };

export interface PhoneEntry {
  id: string;
  key: number;
  label: string;
  active: boolean;
  target: PhoneEntryTarget;
  reach: Reach;
  /** The person's name; never their number. */
  who: string | null;
}

export interface PhoneState {
  /** Twilio credentials, sealing key and an https APP_URL are all present. */
  configured: boolean;
  demo: boolean;
  addons: { phone_line: boolean; phone_voice: boolean };
  line: null | {
    id: string;
    state: LineState;
    /** E.164 */
    number: string | null;
    /** "(555) 123-4567" */
    numberLabel: string | null;
    /** ISO date, when suspended. */
    releaseOn: string | null;
    /** null = the default */
    greeting: string | null;
    afterHours: string | null;
    defaults: { greeting: string; afterHours: string };
    quiet: { enabled: boolean; start: string | null; end: string | null; timeZone: string };
    showOnSite: boolean;
    /** failed = prompt keys spoken in the standard voice */
    voice: { choice: VoiceKey; inUse: "standard" | "custom"; failed: string[] };
  };
  /** By key. */
  entries: PhoneEntry[];
  usage: null | { percent: number; blocked: boolean; month: string };
}

export interface PhoneCall {
  id: string;
  at: string;
  /** Formatted. */
  from: string;
  outcome: CallOutcome;
  label: string | null;
  duration: number | null;
  voicemail: null | {
    duration: number;
    heardAt: string | null;
    /** null = all admins */
    forName: string | null;
    /** null = you may not hear it */
    message: null | { transcript: string | null; status: TranscriptionStatus };
  };
}
