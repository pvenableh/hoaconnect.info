<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import { isEmailWebPath, isFileOpenPath, isLetterPagePath, isMoneyDocPath } from "#core/shared/domains/redirects";

definePageMeta({ layout: "auth-blank" });

const router = useRouter();
const route = useRoute();
const { login } = useDirectusAuth();
// On a custom domain the bound tenant is dictated by the host (resolved into
// activeHoa by domain-detector.global), NOT by the user's default org.
const { activeHoa, isCustomDomain } = useActiveHoa();

// Ref to the login form component for setting errors
const loginFormRef = ref<{ setFormError: (message: string | null, fieldErrors?: { email?: string; password?: string }) => void } | null>(null);

// Shape of the user returned by /api/auth/login (only the fields this page reads)
interface LoginResponseUser {
  email?: string;
  organization?: { id?: string; slug?: string | null; name?: string | null } | null;
}

/** True once signed in and on the way to the next page. */
const signIn = async (values: { email: string; password: string }): Promise<boolean> => {
  console.log('[login] Starting login attempt for:', values.email);

  // Clear any previous form errors
  loginFormRef.value?.setFormError(null);

  try {
    console.log('[login] Calling login API...');
    const response = await login(values.email, values.password);
    const loginUser = response?.user as LoginResponseUser | undefined;
    console.log('[login] Login successful for:', loginUser?.email);

    // A file link (/files/:id) or a receipt or statement link from an email
    // (/money-docs/…) brought them here: back to it. A full load, as it is a
    // server route that ends in the file itself.
    if (isFileOpenPath(route.query.redirect) || isMoneyDocPath(route.query.redirect)) {
      window.location.assign(route.query.redirect);
      return true;
    }
    // A private email's link, or a member page the board's letter links: back to it, which checks who may open it.
    if (isEmailWebPath(route.query.redirect) || isLetterPagePath(route.query.redirect)) {
      await navigateTo(route.query.redirect, { replace: true });
      return true;
    }

    // Check subscription status from response
    const subscriptionInfo = response?.subscriptionInfo;

    // If all organizations have expired subscriptions, redirect to organizations page
    if (subscriptionInfo?.allExpired) {
      toast.warning("Subscription Expired", {
        description: "Your organization subscriptions have expired. Please renew to continue.",
        duration: 5000,
      });
      router.push("/organizations");
      return true;
    }

    // If user has no active org but has some memberships, show warning and redirect to orgs
    if (subscriptionInfo?.memberships?.length > 0 && !subscriptionInfo?.hasActiveOrg) {
      toast.warning("No Active Subscription", {
        description: "Please select an organization or renew your subscription.",
        duration: 5000,
      });
      router.push("/organizations");
      return true;
    }

    // Show success toast - keep it visible during redirect
    toast.success("Login successful!", {
      description: "Redirecting to your dashboard...",
      duration: 10000, // Long duration since page will navigate away
    });

    // Redirect after login. On a CUSTOM DOMAIN, the tenant is fixed by the host —
    // land on that org (resolved into activeHoa by host), never the user's default
    // org, which could belong to a different tenant and would render its content
    // on the wrong domain (e.g. 605lincolnroad.com/1033-lenox).
    // A manager (hat) who can work an area there lands on their queue
    // (resolveHomePath); everyone else on the org root.
    if (isCustomDomain.value) {
      const domainSlug = activeHoa.value?.slug;
      const home = await resolveHomePath(activeHoa.value?.id);
      await navigateTo(domainSlug ? orgHomeUrl(domainSlug, home) : "/", { replace: true });
    } else {
      // Main app host: route to the user's default org slug, or the slug-agnostic
      // /dashboard entry when they have none.
      const org = loginUser?.organization;
      const home = await resolveHomePath(org?.id);
      await navigateTo(org?.slug ? orgHomeUrl(org.slug, home) : "/dashboard", {
        replace: true,
      });
    }
    return true;
  } catch (error: any) {
    console.error('[login] Login failed:', error);
    // Extract error message - handle both Error objects and Nuxt H3 errors
    const rawMessage = failureReason(error, "Couldn't sign you in. Try again.");
    console.log('[login] Error message:', rawMessage);
    const errorMessage = rawMessage.toLowerCase();

    let toastTitle = "Login failed";
    let toastDescription = "Please check your credentials and try again.";
    let formErrorMessage: string | null = null;
    let fieldErrors: { email?: string; password?: string } = {};

    if (errorMessage.includes("invalid") || errorMessage.includes("incorrect") || errorMessage.includes("wrong")) {
      toastTitle = "Invalid credentials";
      toastDescription = "The email or password you entered is incorrect. Please try again.";
      formErrorMessage = "Invalid email or password";
      fieldErrors = { email: " ", password: " " }; // Space to trigger error state without extra message
    } else if (errorMessage.includes("not found") || errorMessage.includes("no user") || errorMessage.includes("user doesn't exist")) {
      toastTitle = "Account not found";
      toastDescription = "No account exists with this email address. Please check your email or sign up.";
      formErrorMessage = "No account found with this email";
      fieldErrors = { email: "No account found" };
    } else if (errorMessage.includes("email") && errorMessage.includes("required")) {
      toastTitle = "Email required";
      toastDescription = "Please enter your email address.";
      fieldErrors = { email: "Email is required" };
    } else if (errorMessage.includes("password") && errorMessage.includes("required")) {
      toastTitle = "Password required";
      toastDescription = "Please enter your password.";
      fieldErrors = { password: "Password is required" };
    } else if (rawMessage) {
      toastDescription = rawMessage;
      formErrorMessage = rawMessage;
    }

    // Show toast notification
    toast.error(toastTitle, {
      description: toastDescription,
      duration: 5000,
    });

    // Set form-level error and field errors
    loginFormRef.value?.setFormError(formErrorMessage, Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined);

    return false;
  }
};

const saving = useSaving();
const handleSubmit = (values: { email: string; password: string }) =>
  saving.run(async () => {
    // Signed in: the form stays held until the redirect takes this page away.
    if (await signIn(values)) await new Promise(() => {});
  });

// One-click "Try the app": sign into the shared, sandboxed demo account, then a
// full navigation so the server picks up the fresh session and lands us on the
// demo dashboard. Fails quietly (feature is off when demo creds aren't set).
const handleTryDemo = () => saving.run("demo", async () => {
  try {
    // Dev only: `/auth/login?demoRole=owner` signs in as that demo persona, so
    // a phone (the iOS simulator) can walk a resident's pages; the server
    // ignores `role` outside dev (core/server/api/demo/login.post.ts).
    const demoRole = import.meta.dev ? (useRoute().query.demoRole as string | undefined) : undefined;
    const res = await $fetch<{ success: boolean; redirect: string }>("/api/demo/login", {
      method: "POST",
      ...(demoRole ? { body: { role: demoRole } } : {}),
    });
    toast.success("Welcome to the demo", { description: "Loading a sample community…", duration: 8000 });
    window.location.assign(res?.redirect || "/demo/dashboard");
    await new Promise(() => {});
  } catch {
    toast.error("Demo unavailable", { description: "The live demo isn't available right now." });
  }
});

const handleForgotPassword = () => {
  router.push("/auth/forgot-password");
};

const handleRegister = () => {
  router.push("/auth/register");
};
</script>

<template>
  <AuthShell>
    <div :ref="saving.root">
      <AuthLoginForm
        ref="loginFormRef"
        :saving="saving.is()"
        @submit="handleSubmit"
        @forgot-password="handleForgotPassword"
        @register="handleRegister"
      />

      <!-- One-click sandbox: no signup, no credentials -->
      <div class="mt-6 pt-5 border-t t-border">
        <AppButton
          variant="outline"
          size="lg"
          class="w-full"
          :saving="saving.is('demo')"
          saving-label="Loading demo…"
          @click="handleTryDemo"
        >
          <Icon name="lucide:play" />
          Try the live demo
        </AppButton>
        <p class="mt-2 text-center type-meta">Explore a sample community — no account needed.</p>
      </div>
    </div>
  </AuthShell>
</template>
