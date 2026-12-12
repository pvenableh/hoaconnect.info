/**
 * A person's language and time zone (the account page's "Language and time
 * zone" sheet).
 *
 * Where each is kept:
 *   · the language on Directus's own `directus_users.language`, in Directus's
 *     codes (`en-US`, `es-ES`, ...). The app offers four languages by their
 *     short code (`en`, `es`, `fr`, `de`); `toDirectusLanguage` and
 *     `fromDirectusLanguage` map between the two, so a code Directus itself
 *     wrote (`es-MX`, `fr-CA`) still reads as its language;
 *   · the time zone on the per-person `directus_users.app_prefs.timeZone`
 *     (core/shared/nav/app-prefs.ts), written through `/api/user/app-prefs`.
 *
 * The app is not translated: the language is kept, shown and returned, and
 * nothing renders in it yet. The time zone is used where the app already shows
 * a date on a wall clock for this person (`personTimeZone`), and in the times
 * an email states: meeting and vote reminders and the meeting announcement
 * read on it, with the zone named (core/server/utils/member-time-zones.ts).
 */
import { validTimeZone } from "#core/shared/email/recurrence";
import { US_TIME_ZONES } from "#core/shared/org-timezone";

/**
 * Whether Account offers a language. Off until the app is translated: a
 * choice that changes nothing reads as broken. The stored language, the
 * app-prefs route and the mapping below stay, so turning this on is the only
 * change a translation needs here.
 */
export const LANGUAGE_SETTING_SHOWN = false;

export const USER_LANGUAGES = [
  { value: "en", label: "English", directus: "en-US" },
  { value: "es", label: "Spanish", directus: "es-ES" },
  { value: "fr", label: "French", directus: "fr-FR" },
  { value: "de", label: "German", directus: "de-DE" },
] as const;

export type UserLanguage = (typeof USER_LANGUAGES)[number]["value"];

export const isUserLanguage = (v: unknown): v is UserLanguage => USER_LANGUAGES.some((l) => l.value === v);

/** The app's short code as Directus stores it; null for anything else. */
export function toDirectusLanguage(code: unknown): string | null {
  return USER_LANGUAGES.find((l) => l.value === code)?.directus ?? null;
}

/** A stored Directus code (`es-ES`, `es-MX`, `es`) as the app's short code; null when it is none of the four. */
export function fromDirectusLanguage(stored: unknown): UserLanguage | null {
  if (typeof stored !== "string" || !stored) return null;
  const base = stored.split(/[-_]/)[0]!.toLowerCase();
  return isUserLanguage(base) ? base : null;
}

/** The zones the account sheet offers: the community choices, then a few abroad. */
export const USER_TIME_ZONES: ReadonlyArray<{ value: string; label: string }> = [
  ...US_TIME_ZONES,
  { value: "Europe/London", label: "London" },
  { value: "Europe/Paris", label: "Paris" },
  { value: "Asia/Tokyo", label: "Tokyo" },
];

/** The person's own zone when they chose a real one, else the fallback (their community's, or the device's). */
export function personTimeZone(own: unknown, fallback: string): string {
  return validTimeZone(own) ?? fallback;
}
