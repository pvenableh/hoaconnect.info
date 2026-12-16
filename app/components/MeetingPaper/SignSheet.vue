<script setup lang="ts">
/**
 * Sign approved minutes with a typed name (docs/spec-meeting-papers.md, "Signing the minutes"). One form for
 * the minutes page and the member's meeting page. The name is never filled in for the person: it is theirs
 * to type. Who may sign, and the role printed beside the name, are the server's word; nothing here says a
 * signature meets a community's bylaws or the law.
 */
import { toast } from "vue-sonner";
import { cleanSignedName } from "#core/shared/home/forms";

const props = defineProps<{ open: boolean; saving: boolean; root: (el: any) => void }>();
const emit = defineEmits<{ "update:open": [value: boolean]; confirm: [name: string] }>();

const name = ref("");
watch(
  () => props.open,
  (open) => {
    if (open) name.value = "";
  }
);
function submit() {
  const clean = cleanSignedName(name.value);
  if (!clean) return void toast.error("Type your full name to sign.");
  emit("confirm", clean);
}
</script>

<template>
  <AppBottomSheet :open="open" title="Sign these minutes" description="Sign the approved minutes with your typed name." size="sm" @update:open="emit('update:open', $event)">
    <form :ref="root" class="space-y-4 py-2" data-testid="minutes-sign-form" @submit.prevent="submit">
      <p class="text-sm font-medium t-text" data-testid="minutes-sign-statement">You are signing that these minutes are the true record of the meeting.</p>
      <div>
        <label class="text-sm font-medium t-text" for="sign-name">Your full name</label>
        <input id="sign-name" v-model="name" type="text" name="signed-name" autocomplete="off" required maxlength="120" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" data-testid="minutes-sign-name" />
      </div>
      <p class="type-meta">
        Your name, your role, the time, and your device's details are kept with the signature. Your name and role show on the minutes and the PDF.
        If the minutes change later, the signature is withdrawn and nobody is told.
      </p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="submit" :saving="saving" saving-label="Signing…" data-testid="minutes-sign-confirm">Sign minutes</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
