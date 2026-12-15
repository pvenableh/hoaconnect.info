/**
 * useMemberInvites — Invite selected and Resend selected on the Members roster
 * (docs/plan-ux-rollout.md W8.2, 2.9 "Member management"). Both run after the
 * selection's confirm names the count (`invitePlan`, `inviteConfirmText`).
 *
 * Invite goes through the bulk route the import uses
 * (`POST /api/hoa/invite-members`: three reads for the whole list, one create,
 * the same gate as one invitation), so a member the server refuses comes back
 * as skipped with its reason. Resend is the Pending tab's call, once each.
 */
import { toast } from "vue-sonner";
import { residencyFor } from "#core/shared/members/residency";
import { primaryUnit } from "#core/shared/members/roster-filters";
import { failureReason } from "#core/shared/failure-reason";

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

export function useMemberInvites(orgId: MaybeRefOrGetter<string | null | undefined>) {
  const busy = ref(false);

  /** Invite members not yet on the portal. Resolves to how many were sent. */
  async function inviteMany(members: readonly any[]): Promise<number> {
    if (!members.length) return 0;
    busy.value = true;
    try {
      const res = await $fetch<{ created: number; results: { name: string; email: string; error: string | null }[] }>("/api/hoa/invite-members", {
        method: "POST",
        body: {
          organizationId: toValue(orgId),
          rows: members.map((m, i) => ({
              line: i + 1,
              firstName: m.first_name ?? "",
              lastName: m.last_name ?? "",
              email: m.email ?? "",
              unit: String(primaryUnit(m)?.unit_number ?? ""),
              // The invite route takes owner or tenant; anyone else is invited as the owner side.
              type: residencyFor(m) === "tenant" ? "tenant" : "owner",
          })),
        },
      });
      const skipped = (res.results ?? []).filter((r) => r.error);
      if (res.created) toast.success(`Invited ${plural(res.created, "member", "members")}`);
      if (skipped.length) {
        toast.warning(`${plural(skipped.length, "invitation", "invitations")} not sent`, {
          description: skipped.map((s) => `${s.name || s.email}: ${s.error}`).join(" "),
        });
      }
      return res.created ?? 0;
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't send the invitations"));
      return 0;
    } finally {
      busy.value = false;
    }
  }

  /** Resend outstanding invitations, one call each. Resolves to how many went. */
  async function resendMany(invitationIds: readonly string[]): Promise<number> {
    let done = 0;
    busy.value = true;
    try {
      for (const invitationId of invitationIds) {
        try {
          await $fetch("/api/hoa/resend-invitation", { method: "POST", body: { invitationId } });
          done++;
        } catch (e: any) {
          toast.error(failureReason(e, "Couldn't resend an invitation"));
        }
      }
    } finally {
      busy.value = false;
    }
    if (done) toast.success(`Resent ${plural(done, "invitation", "invitations")}`);
    return done;
  }

  return { busy, inviteMany, resendMany };
}
