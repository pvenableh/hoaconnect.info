/**
 * useApprovalDecide — approve or decline a money approval
 * (`POST /api/org/money/approvals/:id/decide`; the server decides again, as on
 * the Approvals page). Extracted from HomeBoardNeeds so the home's approve
 * sheet uses the same call. Never on a swipe: money is an explicit tap.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

export type ApprovalDecision = "approve" | "reject";

export function useApprovalDecide(orgId: MaybeRefOrGetter<string | null | undefined>) {
  const busy = ref<string | null>(null);

  /** True when the server recorded the decision. */
  async function decide(id: string, decision: ApprovalDecision, note?: string | null): Promise<boolean> {
    busy.value = id;
    try {
      await $fetch(`/api/org/money/approvals/${id}/decide`, {
        method: "POST",
        body: { orgId: toValue(orgId), decision, note: note || null },
      });
      toast.success(decision === "approve" ? "Approved" : "Rejected");
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "That didn't work"));
      return false;
    } finally {
      busy.value = null;
    }
  }

  return { decide, busy };
}
