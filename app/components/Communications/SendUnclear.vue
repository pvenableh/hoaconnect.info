<script setup lang="ts">
/** Beside a Send that is off because its last press may have gone out (useSendOnce). */
defineProps<{ emailId?: string }>();
const comms = useCommsBase();
const { navigateToOrg } = useOrgNavigation();
</script>

<template>
  <div class="space-y-2" role="alert" data-testid="send-unclear">
    <p class="type-meta text-destructive">
      We didn't get an answer, so this may have gone out. Check it before you send again, or everyone could get it twice.
    </p>
    <AppButton variant="outline" size="sm" @click="navigateToOrg(comms.path(emailId ? `/${emailId}` : ''))">Check what was sent</AppButton>
  </div>
</template>
