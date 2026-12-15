<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({ layout: "auth-blank" });

const router = useRouter();
const route = useRoute();
const { resetPassword } = useDirectusAuth();
const saving = useSaving();
const done = ref(false);

// Get token from query params (e.g., /auth/reset-password?token=abc123)
const token = computed(() => (route.query.token as string) || "");

const handleSubmit = async (values: { password: string; token: string }) => {
  if (!values.token) {
    toast.error("Invalid reset link", {
      description: "Please use the link from your email.",
    });
    return;
  }

  await saving.run(async () => {
    try {
      await resetPassword(values.token, values.password);
      // The form's success state carries the "Continue to login" button.
      done.value = true;
    } catch (error: any) {
      toast.error("Reset failed", {
        description:
          failureReason(error, "Please try again or request a new reset link."),
      });
    }
  });
};

const handleLogin = () => {
  router.push("/auth/login");
};
</script>

<template>
  <AuthShell back-to="/auth/login" back-label="Back to login">
    <div :ref="saving.root">
      <AuthPasswordResetForm
        :token="token"
        :done="done"
        :saving="saving.is()"
        @submit="handleSubmit"
        @login="handleLogin"
      />
    </div>
  </AuthShell>
</template>
