/**
 * useMeetingRooms — the Meetings hub's side of the live room (docs/plan-community-simple.md §2.1, package 2.5).
 *
 * The room opens OVER the Meetings page, and the URL says which: `?live=<sessionId>` for a room, `?plan=1` for
 * "Plan with the assistant" (the whole association, no meeting). So a refresh, a shared link and the old Board
 * Room path all land in the same place, and closing the room is taking the key off the query.
 *
 * Start and Join are for an admin or a seated board member, the same pair the session routes admit
 * (`mayRunMeetingRoom`); the assistant is not needed. Everyone else gets no controls and no reads.
 */
import { failureReason } from "#core/shared/failure-reason";
import { mayRunMeetingRoom, meetingRoomParams, roomForMeeting, roomsWithoutMeeting } from "#core/shared/meetings/room";
import type { BoardroomSession } from "#core/app/composables/useBoardroomSession";

/** How often the hub asks which rooms are live while it is open. */
const LIST_MS = 15000;

export function useMeetingRooms(orgId: Ref<string | null | undefined>) {
  const route = useRoute();
  const router = useRouter();
  const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain } = useCurrentDomainAccess();

  const canRun = computed(() =>
    mayRunMeetingRoom({ admin: isAdminOfCurrentDomain.value, seat: isBoardMemberOfCurrentDomain.value }),
  );
  const live = ref<BoardroomSession[]>([]);
  const starting = ref<string | null>(null);
  const error = ref<string | null>(null);

  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  /** The room open over the page, from the URL. */
  const openSessionId = computed(() => {
    const v = one(route.query.live);
    return typeof v === "string" && v ? v : null;
  });
  const planOpen = computed(() => one(route.query.plan) === "1");
  const roomOpen = computed(() => canRun.value && (!!openSessionId.value || planOpen.value));

  async function refresh() {
    if (!orgId.value || !canRun.value) {
      live.value = [];
      return;
    }
    try {
      const res = await $fetch<{ sessions: BoardroomSession[] }>("/api/ai/director/sessions", { query: { orgId: orgId.value } });
      live.value = res.sessions || [];
    } catch {
      // Which rooms are live must never break the list under it.
      live.value = [];
    }
  }

  const roomOf = (meetingId: string | number | null | undefined) => roomForMeeting(live.value, meetingId);
  const otherRooms = computed(() => roomsWithoutMeeting(live.value));

  function setQuery(patch: Record<string, string | null>) {
    const query: Record<string, any> = { ...route.query };
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) delete query[k];
      else query[k] = v;
    }
    return router.replace({ path: route.path, query });
  }

  /** Join a room that is already live. */
  const join = (sessionId: string | number) => setQuery({ live: String(sessionId), plan: null });
  /** Plan with the assistant, for the whole association. */
  const openPlan = () => setQuery({ plan: "1", live: null });
  /** Close the room over the page. Closing is not leaving: the room stays live and Join brings you back. */
  const close = () => setQuery({ live: null, plan: null });

  /** Start a meeting's room, or join it if someone already has. */
  async function start(meeting: { id: string | number; title?: string | null }) {
    if (!orgId.value || !canRun.value || starting.value) return;
    const already = roomOf(meeting.id);
    if (already) return join(already.id);
    starting.value = String(meeting.id);
    error.value = null;
    try {
      const res = await $fetch<{ session: BoardroomSession | null; provisioned: boolean }>("/api/ai/director/sessions", {
        method: "POST",
        body: { orgId: orgId.value, ...meetingRoomParams(meeting) },
      });
      if (!res.provisioned || !res.session) {
        error.value = "The meeting room is not set up yet.";
        return;
      }
      live.value = [res.session, ...live.value.filter((s) => String(s.id) !== String(res.session!.id))];
      await join(res.session.id);
    } catch (e: any) {
      error.value = failureReason(e, "Could not start the meeting.");
    } finally {
      starting.value = null;
    }
  }

  // Keep the Live badges honest while the page is open; a hidden tab asks nothing.
  let timer: ReturnType<typeof setInterval> | null = null;
  if (!import.meta.server) {
    onMounted(() => {
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, LIST_MS);
    });
    onScopeDispose(() => {
      if (timer) clearInterval(timer);
    });
  }
  watch([orgId, canRun], () => void refresh(), { immediate: true });

  return { canRun, live, otherRooms, roomOf, openSessionId, planOpen, roomOpen, starting, error, refresh, start, join, openPlan, close };
}

export type MeetingRooms = ReturnType<typeof useMeetingRooms>;
