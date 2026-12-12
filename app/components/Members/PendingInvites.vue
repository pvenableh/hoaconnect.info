<script setup lang="ts">
/**
 * MembersPendingInvites — the Pending tab of the admin Members page (split out
 * of MembersPage in docs/plan-ux-rollout.md W8.1): invitations nobody has
 * accepted or canceled, each with Resend and Cancel. Expired ones stay: the fix
 * for an expired invitation is Resend.
 */
import { toast } from "vue-sonner";

defineProps<{
  /** Outstanding invitations (isOutstandingInvitation). */
  invitations: any[];
  roleLabel: (roleId: string | null | undefined) => string;
}>();
const emit = defineEmits<{ invite: []; changed: [] }>();

const { confirm } = useConfirm();

const formatDate = (date: string) => new Date(date).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
const isExpired = (expiresAt: string) => new Date(expiresAt) < new Date();

const cancellingInvitation = ref<string | null>(null);
const handleCancelInvitation = async (invitationId: string) => {
  if (!(await confirm({ title: "Cancel this invitation?", confirmLabel: "Cancel Invitation", cancelLabel: "Keep", destructive: true }))) return;
  cancellingInvitation.value = invitationId;
  try {
    await $fetch("/api/hoa/cancel-invitation", { method: "POST", body: { invitationId } });
    toast.success("Invitation canceled");
    emit("changed");
  } catch (error: any) {
    toast.error(error.data?.message || "Failed to cancel invitation");
  } finally {
    cancellingInvitation.value = null;
  }
};

const resendingInvitation = ref<string | null>(null);
const handleResendInvitation = async (invitationId: string) => {
  resendingInvitation.value = invitationId;
  try {
    await $fetch("/api/hoa/resend-invitation", { method: "POST", body: { invitationId } });
    toast.success("Invitation resent successfully");
    emit("changed");
  } catch (error: any) {
    toast.error(error.data?.message || "Failed to resend invitation");
  } finally {
    resendingInvitation.value = null;
  }
};
</script>

<template>
<div class="space-y-4">
  <AppCard>
    <div class="p-6 space-y-1.5">
      <CardTitle>Pending Invitations</CardTitle>
      <CardDescription>
        Track invitations that haven't been accepted yet
      </CardDescription>
    </div>
    <CardContent>
      <div class="space-y-3">
        <div
          v-for="invitation in invitations"
          :key="invitation.id"
          class="flex items-center justify-between p-4 border rounded-lg"
          :class="{
            't-bg-subtle t-border': isExpired(
              invitation.expires_at
            ),
          }"
        >
          <div class="flex-1">
            <div class="flex items-center gap-3">
              <div>
                <p class="font-medium">{{ invitation.email }}</p>
                <p class="text-sm t-text-secondary">
                  Role: {{ roleLabel(invitation.role) }}
                </p>
                <p class="text-xs t-text-muted mt-1">
                  Invited by
                  {{ invitation.invited_by?.first_name }}
                  {{ invitation.invited_by?.last_name }} on
                  {{ formatDate(invitation.date_created) }}
                </p>
              </div>
            </div>
          </div>
          <div class="flex items-center gap-4">
            <div class="text-right">
              <div
                v-if="isExpired(invitation.expires_at)"
                class="text-xs bg-destructive/15 text-destructive px-2 py-1 rounded"
              >
                Expired
              </div>
              <div
                v-else
                class="text-xs bg-warning/15 text-warning px-2 py-1 rounded"
              >
                Pending
              </div>
              <p class="text-xs t-text-muted mt-1">
                Expires {{ formatDate(invitation.expires_at) }}
              </p>
            </div>
            <div class="flex gap-2">
              <AppButton
                @click="handleResendInvitation(invitation.id)"
                variant="outline"
                size="sm"
                :disabled="resendingInvitation === invitation.id"
              >
                <Icon
                  v-if="resendingInvitation === invitation.id"
                  name="lucide:loader-2"
                  class="w-4 h-4 animate-spin"
                />
                <Icon v-else name="lucide:send" class="w-4 h-4" />
                <span class="ml-1 hidden sm:inline">Resend</span>
              </AppButton>
              <AppButton
                @click="handleCancelInvitation(invitation.id)"
                variant="destructive"
                size="sm"
                :disabled="cancellingInvitation === invitation.id"
              >
                <Icon
                  v-if="cancellingInvitation === invitation.id"
                  name="lucide:loader-2"
                  class="w-4 h-4 animate-spin"
                />
                <Icon v-else name="lucide:x" class="w-4 h-4" />
                <span class="ml-1 hidden sm:inline">Cancel</span>
              </AppButton>
            </div>
          </div>
        </div>

        <AppEmptyState
          v-if="!invitations?.length"
          icon="lucide:mail-check"
          title="No pending invitations"
          description="Everything sent has been accepted or has expired."
        >
          <AppButton variant="outline" @click="emit('invite')">
            <Icon name="lucide:user-plus" />
            Invite someone
          </AppButton>
        </AppEmptyState>
      </div>
    </CardContent>
  </AppCard>
</div>
</template>
