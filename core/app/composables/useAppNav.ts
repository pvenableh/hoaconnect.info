// useAppNav — the notification badges' app keys, and the colour ramp of the
// PUBLIC landing's dock (Org/Landing/LandingDock.vue), which keeps its own
// look: it is the "fresh" ramp that was every visitor's default. The app's own
// navigation reads the registry (core/shared/nav/registry.ts).

export interface HSL {
  h: number;
  s: number;
  l: number;
}

// Aquamarine through bright sky blue (ported from Earnest's Sea Mist).
export const LANDING_RAMP: readonly HSL[] = [
  { h: 163, s: 100, l: 75 },
  { h: 171, s: 80, l: 69 },
  { h: 180, s: 66, l: 63 },
  { h: 188, s: 70, l: 61 },
  { h: 194, s: 73, l: 59 },
  { h: 202, s: 69, l: 59 },
  { h: 213, s: 64, l: 56 },
  { h: 239, s: 53, l: 59 },
  { h: 261, s: 60, l: 56 },
  { h: 278, s: 70, l: 52 },
];

// Gappy sampling: spread `count` picks across a ramp of `sourceLen` (Earnest)
export function pickGappy(sourceLen: number, count: number): number[] {
  if (count <= 1) return [0];
  if (count >= sourceLen)
    return Array.from({ length: count }, (_, i) => Math.min(i, sourceLen - 1));
  const step = (sourceLen - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => Math.round(i * step));
}

// Map unread notifications onto per-app badge counts, keyed by app `key`. A
// single notification type fans out to BOTH the admin hub key and the member
// leaf key (e.g. a meeting → "community" for the admin dock AND "meetings" for the
// member dock) — extra keys are harmless since each surface only reads
// counts[app.key] for the apps it actually renders. Keeping this in one place is
// what stops the dock and the sidebar badge maps from drifting apart.
const NOTIF_BADGE_KEYS: Record<string, string[]> = {
  announcement: ["community"],
  email: ["community"],
  meeting: ["community", "meetings"],
  document: ["community", "documents"],
  // The admin's Payments hub only: a resident's Pay counts what is due now
  // (useMyChargesDue), not notices, which lit it for next month's dues.
  payment: ["payments"],
  membership: ["people"],
  request: ["requests", "my-requests"],
};

export function badgeCountsFor(
  notifications: readonly { readonly type?: string | null; readonly isRead?: boolean }[] | null | undefined,
  // Unread channel messages. Channels are deliberately off the dock (they open
  // as a slide-over from the top nav), but they live UNDER Communications, so
  // their unread rolls into that section's badge — otherwise the one surface
  // that counts unread messages is the one place the dock stays silent about.
  // Passed in rather than read here so this stays a pure mapping function.
  channelUnread = 0,
  // Emails of this org mid-send (the send queue, Phase 3b): Communications
  // shows them until they finish, so a send running in the background is
  // visible from anywhere.
  sendingEmails = 0,
  // A resident's charges due now (useMyChargesDue): the Pay badge.
  chargesDue = 0
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const n of notifications || []) {
    if (n.isRead) continue;
    for (const key of NOTIF_BADGE_KEYS[n.type ?? ""] ?? []) {
      counts[key] = (counts[key] || 0) + 1;
    }
  }
  const channels = Math.max(0, Math.floor(Number(channelUnread) || 0));
  if (channels) counts.community = (counts.community || 0) + channels;
  const sending = Math.max(0, Math.floor(Number(sendingEmails) || 0));
  if (sending) counts.community = (counts.community || 0) + sending;
  const due = Math.max(0, Math.floor(Number(chargesDue) || 0));
  if (due) counts.pay = due;
  return counts;
}

export function useAppNav() {
  // Per-chip accents for the PUBLIC landing's dock: gappy picks across the
  // fixed ramp, so neighbours contrast.
  const accentsForApps = (apps: readonly unknown[]): HSL[] => {
    const idx = pickGappy(LANDING_RAMP.length, apps.length);
    return apps.map((_, i) => LANDING_RAMP[idx[i]!]!);
  };

  return { accentsForApps };
}
