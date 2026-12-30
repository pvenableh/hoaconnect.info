/**
 * useMentionable — who a comment's @ list offers, and whom a mention already
 * in the text would not reach.
 *
 * The server decides (GET /api/org/comments/mentionable): the list is the
 * people an @mention would notify, so nobody is offered who could not read the
 * comment. It is read once, when the writer enters the field, and filtered here
 * as they type; the Internal note switch narrows it with no second read.
 */
import { assetImageUrl } from "#core/shared/asset-url";
import { mentionsIn } from "./useComments";

/** A person in ChannelEditor's mention popup. */
export interface MentionOption {
  id: string;
  label: string;
  email?: string;
  avatar?: string | null;
}

interface Answer {
  people: { id: string; name: string; avatar: string | null; email?: string | null }[];
  /** Who among them reads an internal note here; null when the writer may not read one. */
  notes: string[] | null;
}

/** Entering the field again after this long reads the list again: access changes. */
const FRESH_MS = 60_000;

const listed = (names: string[]) =>
  names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function useMentionable(input: {
  organizationId: () => string | null;
  targetCollection: () => string;
  targetId: () => string;
  /** The comment being edited: judged as it is stored. */
  commentId?: () => string;
  /** Whether the text is, or is about to be, an internal note. */
  internal: () => boolean;
  body: () => string;
}) {
  const config = useRuntimeConfig();
  const { user } = useDirectusAuth();

  const query = computed(() => ({
    orgId: input.organizationId() ?? "",
    collection: input.targetCollection(),
    id: input.targetId(),
    ...(input.commentId ? { comment: input.commentId() } : {}),
  }));
  const key = computed(() => JSON.stringify(query.value));
  const held = ref<{ key: string; at: number; answer: Answer } | null>(null);
  const answer = computed(() => (held.value?.key === key.value ? held.value.answer : null));
  let reading: { key: string; done: Promise<void> } | null = null;

  /** Read the list, unless it was read moments ago or is on its way. */
  function load(): Promise<void> {
    const k = key.value;
    if (!query.value.orgId || (answer.value && Date.now() - held.value!.at < FRESH_MS)) return Promise.resolve();
    if (reading?.key === k) return reading.done;
    const done = $fetch<Answer>("/api/org/comments/mentionable", { query: query.value })
      .then((res) => {
        if (key.value === k) held.value = { key: k, at: Date.now(), answer: res };
      })
      // Offer no one rather than guess; the next "@" asks again.
      .catch((e) => console.error("Failed to load who can be mentioned:", e))
      .finally(() => {
        if (reading?.key === k) reading = null;
      });
    reading = { key: k, done };
    return done;
  }

  const offered = computed(() => {
    const { people = [], notes = null } = answer.value ?? {};
    // An edited comment's list is already that comment's; a new note's is the notes'.
    if (!input.internal() || input.commentId) return people;
    return people.filter((p) => notes?.includes(p.id));
  });

  /** ChannelEditor's list: at once when it is here, else as soon as it arrives. */
  async function mentionables(): Promise<MentionOption[]> {
    if (!answer.value) await load();
    return offered.value.map((p) => ({
      id: p.id,
      label: p.name,
      email: p.email ?? undefined,
      avatar: p.avatar ? assetImageUrl(config.public.directus.url, p.avatar, "thumb-sm") : null,
    }));
  }

  /**
   * One line naming the people mentioned who would not be told, or "". Only for
   * a writer who reads internal notes here: a resident is not told who lacks access.
   */
  const unreachedLine = computed(() => {
    if (!answer.value?.notes) return "";
    const reached = new Set(offered.value.map((p) => p.id));
    const names = mentionsIn(input.body())
      .filter((m) => m.id !== user.value?.id && !reached.has(m.id))
      .map((m) => m.label || "Someone you mentioned");
    if (!names.length) return "";
    return `${listed(names)} can't read ${input.internal() ? "internal notes here" : "this comment"} and won't be notified.`;
  });

  // A mention that came in with the text, pasted say, before the list was read.
  watch(() => mentionsIn(input.body()).length > 0, (some) => void (some && load()));

  return { load, mentionables, unreachedLine };
}
