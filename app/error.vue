<template>
  <div class="min-h-screen flex items-center justify-center t-bg">
    <div class="text-center max-w-md mx-auto px-6">
      <div class="mb-8">
        <Icon
          name="lucide:alert-triangle"
          class="w-16 h-16 t-text-muted mx-auto mb-4"
        />
        <h1 class="text-4xl text-sophisticated t-text mb-4">
          {{ error.statusCode || "Error" }}
        </h1>
        <p class="text-xl text-elegant t-text-secondary mb-6">
          {{ error.statusMessage || "Something went wrong" }}
        </p>
      </div>

      <div class="space-y-4">
        <AppButton @click="handleError" size="lg">
          <Icon name="lucide:home" class="w-4 h-4 mr-2" />
          Go Home
        </AppButton>

        <AppButton @click="refresh" variant="outline" size="lg">
          <Icon name="lucide:refresh-cw" class="w-4 h-4 mr-2" />
          Try Again
        </AppButton>
      </div>
    </div>
  </div>
</template>

<script setup>

const props = defineProps({
  error: Object,
});

// Follow the app's light or dark choice, like every other page (the error page sits outside the layouts).
useWorkspaceAppearance();

const handleError = () => clearError({ redirect: "/" });
const refresh = () => clearError();

// useHead({
//   title: `Error ${props.error?.statusCode || ""} - Portfolio`,
// });
</script>
