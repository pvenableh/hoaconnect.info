/**
 * The working side of a meeting paper page (docs/plan-meeting-papers.md §3–§5),
 * shared by the agenda page and the minutes page so the save guard, the 409
 * handling, the leave warning and posting exist once.
 *
 *   load       the meeting, its neighbours and the paper (or the old text as blocks)
 *   save       PUT the draft with the row's `date_updated`; a 409 sets `conflict`
 *   keepMine / useTheirs / copyMine   the ways through a conflict, nothing lost
 *   startPost / confirmPost           save first, then the post sheet's confirm, with who it would tell (dry run)
 *   approve                           minutes only: mark the posted minutes approved
 *   sign                              minutes only: sign approved minutes with a typed name (the server decides who may)
 *   leave guard                       a confirm on route change and the browser's own on unload
 *
 * A page calls it from `<script setup>` (after its own awaits, with the selected
 * org id): it registers lifecycle hooks, so it must run in setup.
 */
import { toast } from "vue-sonner";
import type { MeetingPaperWork, MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import type { MinutesSignatureView } from "#core/shared/meetings/paper/signature";
import { paperIsEmpty, type PaperBlock, type PaperKind } from "#core/shared/meetings/paper/blocks";
import { paperToPlainText } from "#core/shared/meetings/paper/plain-text";
import { failureReason } from "#core/shared/failure-reason";

export type PaperOrigin = "paper" | "old-text" | "standard" | "blank" | "last" | "agenda";

export interface UseMeetingPaperOptions {
  meetingId: string;
  kind: PaperKind;
  orgId: Ref<string | null | undefined>;
  /** What an empty paper opens with when there is neither a paper nor old text. */
  fresh: (meeting: any) => { blocks: PaperBlock[]; origin: PaperOrigin };
  /** Runs before the post sheet opens; false stops the post (a confirm that approved minutes will be withdrawn). */
  beforePost?: () => Promise<boolean>;
}

const shortDay = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

export function useMeetingPaper(opts: UseMeetingPaperOptions) {
  const { meetingId, kind } = opts;
  const word = kind === "agenda" ? "agenda" : "minutes";
  const { confirm } = useConfirm();
  const { guardUnsaved } = useUnsavedWork();
  const saving = useSaving();
  const posting = useSaving();

  const papersUrl = (suffix = "") => `/api/org/meetings/${meetingId}/papers/${kind}${suffix}`;

  const loaded = ref(false);
  const loadError = ref("");
  const meeting = ref<any | null>(null);
  const allMeetings = ref<any[]>([]);
  const members = ref<any[]>([]);
  const paper = ref<MeetingPaperWork | null>(null);
  /** Minutes: the server's word on whether this person may approve them. */
  const mayApprove = ref(false);
  /** Minutes: who signed them (only while the signature stands), and whether this person may sign now. */
  const signature = ref<MinutesSignatureView | null>(null);
  const maySign = ref(false);
  const signSeen = ref<string | null>(null);
  const signPlanMessage = ref<string | null>(null);
  const blocks = ref<PaperBlock[]>([]);
  const savedJson = ref("[]");
  const stamp = ref<string | null>(null);
  /** Where the blocks on screen came from, until the first save. */
  const origin = ref<PaperOrigin>("blank");
  const conflict = ref<{ stamp: string | null } | null>(null);

  const dirty = computed(() => JSON.stringify(blocks.value) !== savedJson.value);
  guardUnsaved(dirty);

  const earlier = computed(() => {
    const m = meeting.value;
    if (!m?.meeting_date) return [];
    return allMeetings.value
      .filter((x) => x.id !== m.id && x.meeting_date && new Date(x.meeting_date) < new Date(m.meeting_date))
      .sort((a, b) => +new Date(b.meeting_date) - +new Date(a.meeting_date));
  });

  function adopt(next: MeetingPaperWork | null, seed: PaperBlock[]) {
    paper.value = next;
    stamp.value = next?.date_updated ?? null;
    if (next) {
      blocks.value = next.blocks;
      origin.value = "paper";
    } else if (seed.length) {
      blocks.value = seed;
      origin.value = "old-text";
    } else {
      const f = opts.fresh(meeting.value);
      blocks.value = f.blocks;
      origin.value = f.origin;
    }
    savedJson.value = JSON.stringify(blocks.value);
  }

  function adoptSigning(res: Pick<MeetingPaperWorkResponse, "signature" | "may_sign" | "sign_seen" | "sign_plan_message">) {
    signature.value = res.signature ?? null;
    maySign.value = res.may_sign === true;
    signSeen.value = res.sign_seen ?? null;
    signPlanMessage.value = res.sign_plan_message ?? null;
  }

  /** Read the paper's signing state again (after approving, signing, or a 409). */
  async function reloadSigning() {
    try {
      const res = await $fetch<MeetingPaperWorkResponse>(papersUrl(), { query: { orgId: opts.orgId.value } });
      adoptSigning(res);
      mayApprove.value = res.may_approve === true;
    } catch {
      /* The page keeps what it had. */
    }
  }

  async function load() {
    loadError.value = "";
    try {
      const orgId = opts.orgId.value;
      const list = await $fetch<{ meetings: any[]; members?: any[] }>("/api/org/meetings", { query: { orgId } });
      allMeetings.value = list.meetings ?? [];
      members.value = list.members ?? [];
      meeting.value = allMeetings.value.find((m) => String(m.id) === meetingId) ?? null;
      if (!meeting.value) {
        loadError.value = "That meeting was not found.";
        return;
      }
      const res = await $fetch<MeetingPaperWorkResponse>(papersUrl(), { query: { orgId } });
      adopt(res.paper, res.seed ?? []);
      mayApprove.value = res.may_approve === true;
      adoptSigning(res);
      conflict.value = null;
    } catch (e) {
      loadError.value = failureReason(e, `Couldn't open these ${word}. Try again.`);
    } finally {
      loaded.value = true;
    }
  }
  onMounted(load);

  // ---- Save ----
  async function save(): Promise<boolean> {
    const sent = JSON.stringify(blocks.value);
    const done = await saving.run("save", async () => {
      try {
        const res = await $fetch<{ paper: MeetingPaperWork }>(papersUrl(), {
          method: "PUT",
          body: { orgId: opts.orgId.value, blocks: JSON.parse(sent), date_updated: stamp.value },
        });
        paper.value = res.paper;
        stamp.value = res.paper.date_updated;
        savedJson.value = sent;
        conflict.value = null;
        return true;
      } catch (e: any) {
        if ((e?.statusCode ?? e?.response?.status) === 409) {
          conflict.value = { stamp: e?.data?.data?.date_updated ?? null };
          return false;
        }
        toast.error(failureReason(e, `Couldn't save the ${word}. Try again.`));
        return false;
      }
    });
    if (done) toast.success(`${kind === "agenda" ? "Agenda" : "Minutes"} saved`);
    return !!done;
  }

  // The banner sits above the editor; the writer is usually at the foot of the page.
  watch(conflict, async (c) => {
    if (!c) return;
    await nextTick();
    document.querySelector("[data-testid=paper-conflict]")?.scrollIntoView({ block: "center", behavior: "smooth" });
  });

  /** After a 409: keep what was typed and save it over the newer version. */
  async function keepMine() {
    if (!conflict.value) return;
    let next = conflict.value.stamp;
    if (!next) {
      try {
        const res = await $fetch<MeetingPaperWorkResponse>(papersUrl(), { query: { orgId: opts.orgId.value } });
        next = res.paper?.date_updated ?? null;
      } catch (e) {
        return void toast.error(failureReason(e, `Couldn't check the saved ${word}.`));
      }
    }
    stamp.value = next;
    conflict.value = null;
    await save();
  }
  async function useTheirs() {
    if (!(await confirm({ title: "Replace your changes with theirs?", body: "What you typed here will be lost.", confirmLabel: "Use theirs", destructive: true }))) return;
    await load();
  }
  async function copyMine() {
    try {
      await navigator.clipboard.writeText(paperToPlainText(blocks.value));
      toast.success(`Your ${word} is copied`);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  }

  // ---- Post ----
  const showPost = ref(false);
  const revising = computed(() => !!paper.value?.posted_blocks);
  const hasUnposted = computed(() => dirty.value || !!paper.value?.has_changes || !paper.value);
  const published = computed(() => meeting.value?.is_published === true);
  const empty = computed(() => paperIsEmpty(blocks.value));
  const canPost = computed(() => published.value && !empty.value && !conflict.value && (!revising.value || hasUnposted.value));

  // The send choice (§5): on for a first post; off for a repost, and for an agenda whose meeting has passed.
  const sendNotice = ref(false);
  const notice = ref<{ recipients: number | null; audience: string; demo: boolean; emailBlocked: string | null; alreadyTold: number; notified: number } | null>(null);
  const tooLate = () => kind === "agenda" && !!meeting.value?.meeting_date && new Date(meeting.value.meeting_date).getTime() < Date.now();

  async function startPost() {
    if (opts.beforePost && !(await opts.beforePost())) return;
    if ((dirty.value || !paper.value) && !(await save())) return;
    sendNotice.value = !revising.value && !tooLate();
    notice.value = null;
    showPost.value = true;
    try {
      const plan = await $fetch<any>(papersUrl("/post"), { method: "POST", body: { orgId: opts.orgId.value, dryRun: true, date_updated: stamp.value } });
      notice.value = { recipients: plan.recipients ?? 0, audience: plan.audience ?? "all", demo: plan.demo === true, emailBlocked: plan.emailBlocked ?? null, alreadyTold: plan.alreadyTold ?? 0, notified: plan.notified ?? 0 };
    } catch {
      // No count, no email: the post itself still works.
      notice.value = { recipients: 0, audience: "all", demo: false, emailBlocked: "unavailable", alreadyTold: 0, notified: 0 };
    }
  }
  /** Say what posting did, and who was really told. */
  function postedToast(base: string, n: any) {
    if (!n) toast.success(base);
    else if (n.error || n.skipped === "no-log") toast.warning(`${base}, but nobody was notified.`);
    else if (n.skipped === "already-sent") toast.success(`${base}. Everyone already had this version, so nobody was notified again.`);
    else if (n.emailFailed > 0) toast.warning(`${base}. Emailed ${n.email} of ${n.email + n.emailFailed}; ${n.emailFailed} didn't go.`);
    else if (n.email > 0) toast.success(`${base} and emailed ${n.email}`);
    else if (n.bell > 0) toast.success(`${base} and notified ${n.bell} ${n.bell === 1 ? "member" : "members"} in the app`);
    else toast.warning(`${base}, but nobody was reached.`);
  }
  async function confirmPost() {
    // Still counting: posting now would silently tell nobody, and the same version cannot be posted again to fix it.
    if (!notice.value) return;
    await posting.run("post", async () => {
      try {
        const res = await $fetch<{ paper: MeetingPaperWork; notice?: any }>(papersUrl("/post"), {
          method: "POST",
          body: { orgId: opts.orgId.value, date_updated: stamp.value, send: sendNotice.value && ((notice.value?.recipients ?? 0) > 0 || (notice.value?.notified ?? 0) > 0) },
        });
        const wasRevising = revising.value;
        paper.value = res.paper;
        stamp.value = res.paper.date_updated;
        showPost.value = false;
        postedToast(wasRevising ? "Changes posted" : `${kind === "agenda" ? "Agenda" : "Minutes"} posted`, res.notice);
      } catch (e: any) {
        if ((e?.statusCode ?? e?.response?.status) === 409 && e?.data?.data) {
          showPost.value = false;
          conflict.value = { stamp: e.data.data.date_updated ?? null };
          return;
        }
        toast.error(failureReason(e, `Couldn't post the ${word}. Try again.`));
      }
    });
  }

  // ---- Approve (minutes) ----
  const approving = useSaving();
  async function approve(date: string, atMeeting: string | null): Promise<boolean> {
    const done = await approving.run("approve", async () => {
      try {
        const res = await $fetch<{ paper: MeetingPaperWork }>(papersUrl("/approve"), {
          method: "POST",
          body: { orgId: opts.orgId.value, date, atMeeting, seen: paper.value?.revised_at ?? paper.value?.posted_at ?? null },
        });
        paper.value = res.paper;
        stamp.value = res.paper.date_updated;
        return true;
      } catch (e) {
        toast.error(failureReason(e, "Couldn't mark the minutes approved. Try again."));
        return false;
      }
    });
    if (done) {
      toast.success("Minutes marked approved");
      await reloadSigning();
    }
    return !!done;
  }

  // ---- Sign (minutes) ----
  const signing = useSaving();
  async function sign(signedName: string): Promise<boolean> {
    const done = await signing.run("sign", async () => {
      try {
        await $fetch(papersUrl("/sign"), { method: "POST", body: { orgId: opts.orgId.value, signedName, seen: signSeen.value } });
        return true;
      } catch (e) {
        toast.error(failureReason(e, "Couldn't sign the minutes. Try again."));
        return false;
      }
    });
    await reloadSigning();
    if (done) toast.success("Minutes signed");
    return !!done;
  }

  const statusLine = computed(() => {
    const p = paper.value;
    if (!p) return "Not saved yet";
    if (!p.posted_blocks) return "Draft · not posted";
    const when = p.revised_at ? `Revised ${shortDay(p.revised_at)}` : `Posted ${shortDay(p.posted_at)}`;
    return hasUnposted.value ? `${when} · changes not posted` : when;
  });

  // ---- Leaving ----
  onBeforeRouteLeave(async () => {
    if (!dirty.value) return true;
    return await confirm({ title: "Leave without saving?", body: `Your changes to the ${word} are not saved.`, confirmLabel: "Leave" });
  });
  function warnUnload(e: BeforeUnloadEvent) {
    if (dirty.value) e.preventDefault();
  }
  onMounted(() => window.addEventListener("beforeunload", warnUnload));
  onBeforeUnmount(() => window.removeEventListener("beforeunload", warnUnload));

  return {
    word,
    papersUrl,
    saving,
    posting,
    approving,
    loaded,
    loadError,
    meeting,
    allMeetings,
    members,
    paper,
    mayApprove,
    signature,
    maySign,
    signPlanMessage,
    signing,
    sign,
    reloadSigning,
    blocks,
    savedJson,
    stamp,
    origin,
    conflict,
    dirty,
    earlier,
    load,
    save,
    keepMine,
    useTheirs,
    copyMine,
    showPost,
    sendNotice,
    notice,
    revising,
    hasUnposted,
    published,
    empty,
    canPost,
    startPost,
    confirmPost,
    approve,
    statusLine,
  };
}
