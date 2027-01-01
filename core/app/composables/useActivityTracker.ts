// Client-side portal activity tracker. Batches events and flushes them to
// /api/org/activity (sendBeacon on page-hide so they survive navigation).
//
// Privacy/correctness guards baked in:
//   • only tracks when logged in, an org is selected, and NOT in "view as
//     member" preview (admins previewing the resident view must not pollute
//     real member activity).
//   • identity (member/user/ip) is resolved SERVER-side from the session; the
//     client only sends the event shape.
//
// Module-level queue = one shared buffer on the client (this composable is only
// used client-side, via the .client plugin and explicit calls).

import { isPayLinkPath, type RawActivityEvent, type ActivityEventType } from "#core/shared/activity/events";
import { useScreenOrg, type AddressOf } from "./useScreenOrgId";

/** Each event with the community it happened in: the queue can outlive the page. */
const queue: Array<{ org: string; ev: RawActivityEvent }> = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let sessionId: string | null = null;

function getSessionId(): string | undefined {
  if (import.meta.server) return undefined;
  if (sessionId) return sessionId;
  try {
    const key = "hoa_activity_session";
    let s = sessionStorage.getItem(key);
    if (!s) {
      s = crypto.randomUUID();
      sessionStorage.setItem(key, s);
    }
    sessionId = s;
  } catch {
    sessionId = crypto.randomUUID();
  }
  return sessionId;
}

export interface TrackDownloadOptions {
  targetId: string;
  targetCollection?: string;
  label?: string;
  metadata?: Record<string, unknown>;
}

export function useActivityTracker() {
  const { orgId, orgIdAt } = useScreenOrg();
  const { loggedIn } = useUserSession();
  const { isPreviewingMember } = useViewAs();

  const allowed = () => !import.meta.server && !!loggedIn.value && !isPreviewingMember.value;
  const enabled = computed(() => allowed() && !!orgId.value);

  function enqueue(ev: RawActivityEvent, org = orgId.value) {
    if (!allowed() || !org) return;
    queue.push({ org, ev: { ...ev, sessionId: getSessionId() } });
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flush();
      }, 4000);
    }
  }

  async function flush(useBeacon = false) {
    if (import.meta.server || !queue.length) return;
    const byOrg = new Map<string, RawActivityEvent[]>();
    for (const { org, ev } of queue.splice(0, queue.length)) byOrg.set(org, [...(byOrg.get(org) ?? []), ev]);
    await Promise.all([...byOrg].map(([org, events]) => send(org, events, useBeacon)));
  }

  async function send(org: string, events: RawActivityEvent[], useBeacon: boolean) {
    const payload = JSON.stringify({ orgId: org, events });
    if (useBeacon && typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon("/api/org/activity", new Blob([payload], { type: "application/json" }));
      return;
    }
    try {
      await $fetch("/api/org/activity", {
        method: "POST",
        body: payload,
        headers: { "content-type": "application/json" },
      });
    } catch {
      // Best-effort: activity logging must never surface an error to the user.
    }
  }

  const trackEvent = (type: ActivityEventType, payload: Partial<RawActivityEvent> = {}) =>
    enqueue({ type, ...payload });
  // A pay link's page is public and its path is the credential: never sent.
  // `to`: the router says so before the page on screen has changed.
  const trackPageView = (path: string, to: AddressOf) => (isPayLinkPath(path) ? undefined : enqueue({ type: "page_view", path }, orgIdAt(to)));
  const trackSessionStart = () => enqueue({ type: "session_start" });
  const trackDownload = (opts: TrackDownloadOptions) =>
    enqueue({
      type: "download",
      targetCollection: opts.targetCollection ?? "hoa_documents",
      targetId: opts.targetId,
      label: opts.label,
      metadata: opts.metadata,
    });

  return { enabled, trackEvent, trackPageView, trackSessionStart, trackDownload, flush };
}
