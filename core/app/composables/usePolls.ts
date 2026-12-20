/**
 * usePolls — community feedback polls.
 *
 * Members vote; the community's admins, its board, and a property manager
 * holding its `feedback` grant run the polls. A poll is one vote per member
 * (several options when allow_multiple); a ballot is one vote per unit, cast by
 * any of its current owners (docs/spec-decisions.md).
 *
 * **Everything goes through /api/org/polls**, votes included
 * (docs/spec-decisions.md): the vote route checks the poll is open, its
 * deadline, the audience and ballot eligibility, which a Directus row rule
 * cannot, and it keeps names away from anyone who may not see them. Reads go
 * there too, and not for tidiness: a manager's Directus role policy has no `hoa_polls` at all and
 * should not, because a role permission is the same in every community that
 * manager works for and no admin can turn it off. The per-community grant is
 * only readable server-side, so any control the page renders from `canManage`
 * needs a route behind it or it offers an action the permissions refuse.
 * Closing and reopening additionally write the Community Ledger.
 */

import type { OptionQuestion } from "#core/shared/decisions/questions";
import type { CostShare } from "#core/shared/decisions/cost-share";
import type { TrackFacts } from "#core/shared/track/stage";
import type { DecisionItem } from "#core/shared/decisions/view";
import type { OpenPreflight } from "#core/shared/decisions/opening";

export interface PollOption {
  id: string;
  label: string;
}

/**
 * One decision as the routes give it (core/shared/decisions/view.ts): the
 * poll's fields, its options, the caller's own state (`you`) and results as
 * visibility allows (`results`). Built by the server for this caller.
 */
export type Poll = DecisionItem;

/** What the route says this caller may do — resolved there, never inferred here. */
export interface PollViewer {
  canManage: boolean;
  canVote: boolean;
  /** Reading on a manager grant rather than a seat or an office. */
  viaGrant: boolean;
}

/** A vote route's answer: what happened, and the decision as the caller now sees it. */
export interface VoteAnswer {
  action: "cast" | "changed" | "withdrawn" | null;
  decision: Poll;
}

/** The open route's answer: the preflight, and whether it opened. */
export interface OpenAnswer {
  opened: boolean;
  openedAt?: string;
  preflight: OpenPreflight;
  /** Ideas linked to it that the opening moved to `voting` (docs/spec-ideas.md). */
  ideasMoved?: string[];
}

const NO_VIEWER: PollViewer = { canManage: false, canVote: false, viaGrant: false };

export const usePolls = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /**
   * Which community these polls belong to.
   *
   * The URL wins over the stored selection. `selectedOrgId` resets to the
   * user's first membership on a hard navigation, so a bookmarked
   * `/{slug}/polls` would otherwise ask about a different community and get a
   * plausible empty answer. The server accepts either.
   */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  const hasOrg = () => Object.keys(orgParam()).length > 0;
  /** A decision's own community when it is known: no slug lookup on the server. */
  const orgOf = (poll?: Pick<Poll, "organization"> | null): Record<string, string> =>
    poll?.organization ? { orgId: poll.organization } : orgParam();

  /**
   * Reading polls goes through the server, not Directus.
   *
   * Not for tidiness: a property manager's Directus policy has no `hoa_polls`
   * at all, and it should not — a role permission is the same in every
   * community that manager works for, and no admin can switch it off. The
   * server route reads the per-manager `feedback` grant instead, so the answer
   * is per community and an admin owns it. See core/server/utils/poll-access.ts.
   */
  const listOrgPolls = async (statuses: string[] = ["open", "closed"]) =>
    (await fetchOrgPolls(statuses)).polls;

  /** The same read, keeping the viewer the route resolved. */
  const fetchOrgPolls = async (
    statuses: string[] = ["open", "closed"]
  ): Promise<{ polls: Poll[]; viewer: PollViewer }> => {
    if (!hasOrg()) return { polls: [], viewer: NO_VIEWER };
    return await $fetch<{ polls: Poll[]; viewer: PollViewer }>("/api/org/polls", {
      query: { ...orgParam(), statuses: statuses.join(",") },
    });
  };

  /** One decision with the caller's state and its results, as `GET /api/org/polls/:id` gives it. */
  const getDecision = async (id: string): Promise<{ decision: Poll; viewer: PollViewer; idea?: { id: string; title: string } | null; track?: TrackFacts | null; costShare?: CostShare | null; questions?: OptionQuestion[] }> => {
    if (!hasOrg()) throw new Error("No organization selected");
    return await $fetch<{ decision: Poll; viewer: PollViewer; idea?: { id: string; title: string } | null; track?: TrackFacts | null; costShare?: CostShare | null; questions?: OptionQuestion[] }>(`/api/org/polls/${encodeURIComponent(id)}`, {
      query: orgParam(),
    });
  };

  /** A question on one option, or (with `parentComment`) its answer. */
  const postOptionQuestion = async (
    pollId: string,
    input: { body: string; optionId: string; parentComment?: string }
  ): Promise<{ comment: { id: string } }> =>
    await $fetch<{ comment: { id: string } }>(`/api/org/polls/${encodeURIComponent(pollId)}/comments`, {
      method: "POST",
      body: { ...orgParam(), ...input },
    });

  const getOne = async (id: string): Promise<Poll> => (await getDecision(id)).decision;

  /**
   * Create a poll — through the server, for the same reason reading is.
   *
   * This was a direct Directus insert, and a property manager holding the
   * community's `feedback` grant is shown the "New poll" button (the page
   * renders from `canManage`) while their role policy has no `hoa_polls` at
   * all. The button offered an action the permissions refused. The route reads
   * the grant per community and inserts with the admin token, so a poll a
   * manager creates is indistinguishable from one an admin created.
   *
   * It also resolves the org from the URL rather than `selectedOrgId`, which
   * resets to the user's first membership on a hard navigation — the same trap
   * the reads already avoid.
   */
  const createPoll = async (input: {
    title: string;
    description?: string;
    options: PollOption[];
    allow_multiple?: boolean;
    is_anonymous?: boolean;
    closes_at?: string | null;
    target_audience?: string;
    status?: "draft" | "open";
  }): Promise<{ id: string; status: string }> => {
    if (!hasOrg()) throw new Error("No organization selected");
    // The route makes a draft, always; a poll asked for open is then opened
    // through the open route, which announces it (docs/spec-decisions.md).
    const created = await $fetch<{ id: string; status: string }>("/api/org/polls/create", {
      method: "POST",
      body: {
        ...orgParam(),
        kind: "poll",
        title: input.title,
        description: input.description || null,
        options: input.options,
        allow_multiple: input.allow_multiple || false,
        is_anonymous: input.is_anonymous || false,
        closes_at: input.closes_at || null,
        target_audience: input.target_audience || "all",
      },
    });
    if ((input.status ?? "open") === "draft" || !created?.id) return created;
    const opened = await openDecision(created.id, true);
    return { id: created.id, status: opened.opened ? "open" : created.status };
  };

  /**
   * Closing goes through the server, because closing is the outcome the
   * Community Ledger records — the route reads the tally at the moment of
   * closing and writes it into the append-only record. See
   * core/server/api/org/polls/close.post.ts.
   */
  const closePoll = async (id: string) => {
    if (!hasOrg()) throw new Error("No organization selected");
    return await $fetch("/api/org/polls/close", {
      method: "POST",
      body: { ...orgParam(), pollId: id },
    });
  };

  /**
   * Reopening goes through the server too — and it is NOT the harmless inverse
   * of closing that it looks like.
   *
   * Closing wrote an owner-visible ledger row saying the community decided
   * something. Reopening lets the ballot change, so left silent it leaves the
   * record asserting a decision the community no longer holds. The route writes
   * a `poll_reopened` entry carrying the result being set aside — a correction
   * as a new row, never an edit. See core/server/api/org/polls/reopen.post.ts.
   */
  const reopenPoll = async (id: string) => {
    if (!hasOrg()) throw new Error("No organization selected");
    return await $fetch("/api/org/polls/reopen", {
      method: "POST",
      body: { ...orgParam(), pollId: id },
    });
  };

  /**
   * Put a draft decision to the community. Without `confirm` nothing changes
   * and the answer is the preflight (a ballot: its eligibility list, weighting
   * and rules in words); with it, the decision opens and a ballot's list is
   * frozen. See core/server/api/org/polls/[id]/open.post.ts.
   */
  const openDecision = async (id: string, confirm: boolean): Promise<OpenAnswer> => {
    if (!hasOrg()) throw new Error("No organization selected");
    return await $fetch<OpenAnswer>(`/api/org/polls/${encodeURIComponent(id)}/open`, {
      method: "POST",
      query: { confirm: confirm ? "1" : "0" },
      body: orgParam(),
    });
  };

  /**
   * Cast or change a vote through the vote route. `optionIds` is the whole new
   * choice (one option unless the poll allows several); `unitId` picks the unit
   * on a ballot when the caller owns more than one.
   */
  const vote = async (poll: Poll, optionIds: string[], unitId?: string | null): Promise<VoteAnswer> =>
    await $fetch<VoteAnswer>(`/api/org/polls/${encodeURIComponent(poll.id)}/vote`, {
      method: "POST",
      body: { ...orgOf(poll), optionIds, ...(unitId ? { unitId } : {}) },
    });

  /** Withdraw the caller's vote on a poll. A ballot vote cannot be withdrawn. */
  const withdraw = async (poll: Poll): Promise<VoteAnswer> =>
    await $fetch<VoteAnswer>(`/api/org/polls/${encodeURIComponent(poll.id)}/vote`, {
      method: "DELETE",
      query: orgOf(poll),
    });

  // ── The editor (docs/spec-decisions.md, "Pages" › Editor) ────────────────
  // Create the draft → PUT its options → upload option files and the cover →
  // PATCH its fields → the open preflight → confirm. Every one is a route that
  // checks the caller runs decisions here; a draft is the only thing whose
  // options and files change.

  const pollPath = (id: string, rest = "") => `/api/org/polls/${encodeURIComponent(id)}${rest}`;
  const orgForm = (form: FormData) => {
    for (const [k, v] of Object.entries(orgParam())) form.append(k, v);
    return form;
  };

  /** Make a draft decision: kind, rule fields, rich options. */
  const createDecision = async (input: Record<string, unknown>): Promise<{ id: string; kind: string; status: string }> => {
    if (!hasOrg()) throw new Error("No organization selected");
    return await $fetch("/api/org/polls/create", { method: "POST", body: { ...orgParam(), ...input } });
  };

  /** Draft: any field but kind. Open: body, description and a later deadline. */
  const patchDecision = async (
    id: string,
    fields: Record<string, unknown>
  ): Promise<{ updated: string[]; extended: { from: string; to: string } | null; recorded: boolean | null; recordError: string | null }> =>
    await $fetch(pollPath(id), { method: "PATCH", body: { ...orgParam(), ...fields } });

  /** A draft's whole option list, in order; options sent with a key keep it and their files. */
  const putOptions = async (id: string, options: Record<string, unknown>[]): Promise<{ options: unknown[]; removed: string[] }> =>
    await $fetch(pollPath(id, "/options"), { method: "PUT", body: { ...orgParam(), options } });

  /** One image or PDF attachment for a draft's option (by key). */
  const uploadOptionFile = async (id: string, optionKey: string, kind: "image" | "attachment", file: File) => {
    const form = orgForm(new FormData());
    form.append("kind", kind);
    form.append("file", file);
    return await $fetch<{ option: string; kind: string; file: unknown }>(pollPath(id, `/options/${encodeURIComponent(optionKey)}/files`), {
      method: "POST",
      body: form,
    });
  };

  const removeOptionFile = async (id: string, optionKey: string, fileId: string) =>
    await $fetch(pollPath(id, `/options/${encodeURIComponent(optionKey)}/files/${encodeURIComponent(fileId)}`), {
      method: "DELETE",
      query: orgParam(),
    });

  const uploadCover = async (id: string, file: File) => {
    const form = orgForm(new FormData());
    form.append("file", file);
    return await $fetch(pollPath(id, "/cover"), { method: "POST", body: form });
  };

  const removeCover = async (id: string) => await $fetch(pollPath(id, "/cover"), { method: "DELETE", query: orgParam() });

  /** Throw away a draft with its options, files, cover and comments; an open or closed decision is refused (409). */
  const deleteDraft = async (id: string): Promise<{ deleted: string; files: number }> =>
    await $fetch(pollPath(id), { method: "DELETE", query: orgParam() });

  /** Share a draft as "Coming to a vote", or stop. */
  const shareDraft = async (id: string, shared: boolean): Promise<{ shared_at: string | null }> =>
    await $fetch(`${pollPath(id)}/share`, { method: "POST", body: { ...orgParam(), shared } });

  return {
    shareDraft,
    deleteDraft,
    createDecision,
    patchDecision,
    putOptions,
    uploadOptionFile,
    removeOptionFile,
    uploadCover,
    removeCover,
    listOrgPolls,
    fetchOrgPolls,
    getOne,
    getDecision,
    postOptionQuestion,
    createPoll,
    closePoll,
    reopenPoll,
    openDecision,
    vote,
    withdraw,
  };
};
