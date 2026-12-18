/**
 * Publish draft documents that already exist (a document uploaded as a draft,
 * or one a migration left as one). Until this, the only way a draft became
 * published was the upload form itself: the Documents page could list drafts
 * but not publish them.
 *
 * One confirm that says who it reaches, then POST /api/org/documents/publish,
 * the one route that makes a document readable by a community and records it
 * (it also writes ONE notification to every member for the whole batch, and the
 * email digest carries it to those who get one). Admin, or a property manager
 * with the `documents` grant: the route's own rule.
 *
 *   const { publish, publishing } = usePublishDocuments();
 *   if (await publish(orgId, [doc])) await refresh();
 */
import { ref } from "vue";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

export interface PublishableDocument {
  readonly id: string;
  readonly title?: string | null;
}

interface PublishAnswer {
  published: string[];
  skipped: number;
  recorded: boolean;
  recordError: string | null;
}

/** The confirm's words for `docs`: what is published, and who hears of it. */
export function publishConfirmText(docs: readonly PublishableDocument[]): { title: string; body: string; confirmLabel: string } {
  const one = docs.length === 1;
  const name = docs[0]?.title?.trim();
  return {
    title: one ? (name ? `Publish "${name}"?` : "Publish this document?") : `Publish ${docs.length} documents?`,
    body: `Every member can open ${one ? "it" : "them"} and is notified in the app, and in their email digest if they get one.`,
    confirmLabel: one ? "Publish" : `Publish ${docs.length}`,
  };
}

export function usePublishDocuments() {
  const { confirm } = useConfirm();
  const publishing = ref(false);

  /** True when something was published (the caller refreshes its list). */
  async function publish(orgId: string | null | undefined, docs: readonly PublishableDocument[]): Promise<boolean> {
    const list = docs.filter((d) => !!d?.id);
    if (!orgId || !list.length || publishing.value) return false;
    if (!(await confirm(publishConfirmText(list)))) return false;

    publishing.value = true;
    try {
      const answer = await $fetch<PublishAnswer>("/api/org/documents/publish", {
        method: "POST",
        body: { orgId, documentIds: list.map((d) => d.id) },
      });
      const n = answer.published.length;
      if (!n) {
        toast("Already published", { description: "Nothing changed." });
        return true;
      }
      const what = n === 1 ? "Document published" : `${n} documents published`;
      const it = n === 1 ? "it" : "them";
      if (answer.recordError) toast.warning(what, { description: `Members can open ${it}, but the community's history missed the entry.` });
      else toast.success(what, { description: `Members can open ${it} now.` });
      return true;
    } catch (e) {
      toast.error("Couldn't publish", { description: failureReason(e, "Nothing was published. Try again.") });
      return false;
    } finally {
      publishing.value = false;
    }
  }

  return { publish, publishing };
}
