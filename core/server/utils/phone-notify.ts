/**
 * What the phone line tells people (docs/spec-phone-line.md §9.2, §12, §14.8).
 * PH.3 made these as stubs so the webhooks and the usage code can call them;
 * PH.7 fills the bodies. Both must never throw.
 */

/**
 * Deliver one voicemail (bell, push and email together), once: claim the row by
 * setting `notified_at` where it is empty, then notify the audience. Called by
 * `transcription`, `voicemail-complete` and the sweep. Filled by PH.7.
 */
export async function deliverVoicemail(_callId: string): Promise<void> {}

/** The 80% and 100% notices to every admin, once a month each. Filled by PH.7. */
export async function notifyPhoneUsage(_orgId: string, _event: "alert" | "blocked"): Promise<void> {}
