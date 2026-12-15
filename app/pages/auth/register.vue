<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({ layout: "auth-blank" });

const router = useRouter();
const { register } = useDirectusAuth();
const saving = useSaving();

const handleSubmit = async (values: {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}) =>
  saving.run(async () => {
    try {
      await register({
        email: values.email,
        password: values.password,
        first_name: values.firstName,
        last_name: values.lastName,
      });
      toast.success("Account created!", {
        description: "Please check your email to verify your account.",
      });
      await router.push("/auth/login");
    } catch (error: any) {
      toast.error("Registration failed", {
        description: failureReason(error, "Please try again."),
      });
    }
  });

const handleLogin = () => {
  router.push("/auth/login");
};
</script>

<template>
  <AuthShell>
    <div :ref="saving.root">
      <AuthRegisterForm :saving="saving.is()" @submit="handleSubmit" @login="handleLogin" />
    </div>
  </AuthShell>
</template>
