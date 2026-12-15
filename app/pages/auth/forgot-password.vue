<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({ layout: "auth-blank" });

const router = useRouter();
const { requestPasswordReset } = useDirectusAuth();
const saving = useSaving();
const sent = ref(false);

const handleSubmit = async (values: { email: string }) => {
  await saving.run(async () => {
    try {
      await requestPasswordReset(values.email);
      sent.value = true;
    } catch (error: any) {
      toast.error("Request failed", {
        description: failureReason(error, "Please try again."),
      });
    }
  });
};

const handleBackToLogin = () => {
  router.push("/auth/login");
};
</script>

<template>
  <AuthShell back-to="/auth/login" back-label="Back to login">
    <div :ref="saving.root">
      <AuthPasswordResetRequestForm
        :sent="sent"
        :saving="saving.is()"
        @submit="handleSubmit"
        @back-to-login="handleBackToLogin"
      />
    </div>
  </AuthShell>
</template>
