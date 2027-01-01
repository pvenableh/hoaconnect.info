/**
 * The notices feed, client side — fetch, dismiss, and remember the dismissal.
 *
 * The server is deterministic, which makes dismissal a genuinely client
 * concern: `/api/ai/notices` will return the same notice tomorrow because the
 * fact behind it is still true. "I have seen this and I am not acting on it
 * today" is a statement about the reader, not about the community, so it lives
 * in the reader's own browser rather than in a row everyone shares. A board
 * member dismissing a stale-project notice must not hide it from the treasurer.
 *
 * That choice has a consequence worth stating plainly: dismissals do not follow
 * you to another device, and clearing site data brings everything back. Both
 * are acceptable — the notice is never the record, the underlying row is.
 *
 * Dismissals are scoped per organisation and pruned against what the server
 * currently returns, so the key cannot grow without bound as entities come and
 * go.
 */

import type { AttentionPriority } from "#core/shared/ai/attention";
import { failureReason } from "#core/shared/failure-reason";

export interface AINoticeView {
  id: string;
  priority: AttentionPriority;
  type: "warning" | "insight" | "suggestion";
  icon: string;
  title: string;
  description: string;
  actionLabel?: string;
  actionRoute?: string;
  entityType?: string;
  entityId?: string;
  score: number;
  proposedAction?: { actionType: string; title: string; payload: Record<string, any> };
}

interface NoticesResponse {
  notices: AINoticeView[];
  total: number;
  generatedAt: string;
}

const STORAGE_PREFIX = "hoa.ai-notices.dismissed";

const storageKey = (orgId: string) => `${STORAGE_PREFIX}.${orgId}`;

/** localStorage is absent during SSR and can throw in private modes. */
function readDismissed(orgId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(orgId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(orgId: string, ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(orgId), JSON.stringify(ids));
  } catch {
    /* quota or private mode — dismissal simply doesn't persist */
  }
}

export function useAINotices(
  organizationId: MaybeRefOrGetter<string | null | undefined>,
  opts?: { stateKey?: string }
) {
  const orgId = computed(() => toValue(organizationId) || "");
  const { sees, load: loadAccess } = useAttention();

  // Shared state by default — the org-wide feed is one feed, and the badge, the
  // hub banner and the panel should all see the same list. An entity-scoped
  // caller (Phase 5's Director layer on a detail page) passes its own key so a
  // single record's notices never overwrite the community's.
  const ns = opts?.stateKey ? `ai-notices:${opts.stateKey}` : "ai-notices";
  const all = useState<AINoticeView[]>(`${ns}:all`, () => []);
  // The community the shared list is for, set as a read begins. A late answer for
  // another is dropped, and nothing of one community shows under the next.
  const heldFor = useState<string | null>(`${ns}:org`, () => null);
  const generatedAt = useState<string | null>(`${ns}:at`, () => null);
  const loading = useState<boolean>(`${ns}:loading`, () => false);
  const error = useState<string | null>(`${ns}:error`, () => null);
  const dismissed = useState<string[]>(`${ns}:dismissed`, () => []);

  // A page that was left does not read into the shared list again.
  let left = false;
  if (getCurrentScope()) onScopeDispose(() => (left = true));

  /** Everything the server sent, minus what this browser has dismissed. */
  const notices = computed(() => {
    if (heldFor.value !== orgId.value) return [];
    const hidden = new Set(dismissed.value);
    return all.value.filter((n) => !hidden.has(n.id));
  });

  const counts = computed(() => {
    const c = { urgent: 0, high: 0, medium: 0, low: 0 };
    for (const n of notices.value) c[n.priority] = (c[n.priority] ?? 0) + 1;
    return c;
  });

  /** What the badge shows: the ones that actually want an answer. */
  const actionableCount = computed(() => counts.value.urgent + counts.value.high);

  async function refresh(opts?: { entityType?: string; entityId?: string }): Promise<void> {
    const org = orgId.value;
    if (left) return;
    if (heldFor.value !== org) {
      heldFor.value = org;
      all.value = [];
    }
    await loadAccess();
    if (heldFor.value !== org) return;
    if (!org || !sees()) {
      all.value = [];
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      const query: Record<string, string> = { orgId: org };
      if (opts?.entityType && opts?.entityId) {
        query.entityType = opts.entityType;
        query.entityId = opts.entityId;
      }
      const scoped = !!(opts?.entityType && opts?.entityId);
      const res = await $fetch<NoticesResponse>("/api/ai/notices", { query });
      if (heldFor.value !== org) return;
      all.value = res.notices || [];
      generatedAt.value = res.generatedAt || null;

      // Prune dismissals against what still exists. Without this the key grows
      // forever — every resolved request leaves its dismissal behind.
      //
      // ONLY on an org-wide fetch. A response about one record is not evidence
      // about any other, and pruning against it would delete every dismissal in
      // the community the moment somebody opened a request — the notices you
      // hid this morning reappearing because you clicked into a ticket.
      const stored = readDismissed(org);
      if (scoped) {
        dismissed.value = stored;
      } else {
        const live = new Set(all.value.map((n) => n.id));
        const kept = stored.filter((id) => live.has(id));
        dismissed.value = kept;
        if (kept.length !== stored.length) writeDismissed(org, kept);
      }
    } catch (e: any) {
      if (heldFor.value !== org) return;
      // A member without board standing gets a 403 here, which is correct and
      // not worth surfacing as a failure — they simply have no feed.
      if (e?.statusCode === 403) {
        all.value = [];
      } else {
        error.value = failureReason(e, "Could not load notices");
      }
    } finally {
      if (heldFor.value === org) loading.value = false;
    }
  }

  function dismiss(id: string): void {
    if (!id || !orgId.value) return;
    if (dismissed.value.includes(id)) return;
    const next = [...dismissed.value, id];
    dismissed.value = next;
    writeDismissed(orgId.value, next);
  }

  function restore(id: string): void {
    const next = dismissed.value.filter((v) => v !== id);
    dismissed.value = next;
    if (orgId.value) writeDismissed(orgId.value, next);
  }

  function restoreAll(): void {
    dismissed.value = [];
    if (orgId.value) writeDismissed(orgId.value, []);
  }

  /** Load this org's dismissals out of localStorage — client only. */
  function hydrateDismissed(): void {
    if (!orgId.value) return;
    dismissed.value = readDismissed(orgId.value);
  }

  return {
    notices,
    all,
    counts,
    actionableCount,
    dismissed,
    loading,
    error,
    generatedAt,
    refresh,
    dismiss,
    restore,
    restoreAll,
    hydrateDismissed,
  };
}
