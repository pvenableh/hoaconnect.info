<script setup lang="ts">
/**
 * HomeSignSheet — sign one form: read the document, type your name, sign
 * (docs/scope-notices-and-forms.md, step 4). The server records the time, IP
 * and browser (`POST /api/org/forms/sign`). Extracted from HomeSignForms so the
 * home's card stack opens the same sheet. The sheet cannot be dragged or
 * escaped away (`persistent`): a half-typed signature is not thrown out by a
 * stray pull.
 */
import { toast } from "vue-sonner";
import { cleanSignedName, type OwedForm } from "#core/shared/home/forms";

const props = defineProps<{ open: boolean; form: OwedForm | null; organizationId: string | null | undefined }>();
const emit = defineEmits<{ "update:open": [open: boolean]; signed: [id: string] }>();

const typedName = ref("");
const agreed = ref(false);
const saving = useSaving();
const canSign = computed(() => agreed.value && !!cleanSignedName(typedName.value));

watch(
  () => [props.open, props.form?.id],
  ([open]) => {
    if (open) {
      typedName.value = "";
      agreed.value = false;
    }
  },
);

async function sign() {
  const form = props.form;
  if (!form || !canSign.value) return;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/forms/sign", { method: "POST", body: { orgId: props.organizationId, formId: form.id, signedName: typedName.value } });
      toast.success(`Signed ${form.title}`);
      emit("update:open", false);
      emit("signed", form.id);
    } catch {
      toast.error("Could not record your signature. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" :title="form?.title ?? 'Sign form'" description="Read it, then type your name to sign." persistent @update:open="emit('update:open', $event)">
    <form v-if="form" :ref="saving.root" class="space-y-4 p-1" data-testid="home-sign-sheet" @submit.prevent="sign">
      <p v-if="form.description" class="text-sm t-text-muted">{{ form.description }}</p>
      <a
        v-if="form.hasDocument"
        :href="`/api/org/forms/${form.id}/document?orgId=${organizationId}`"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-1.5 text-sm font-medium underline underline-offset-4"
      >
        <Icon name="i-lucide-file-text" class="h-4 w-4" /> Read the document
      </a>
      <div class="space-y-1.5">
        <label for="sign-name" class="text-sm font-medium t-text">Type your full name</label>
        <AppInput id="sign-name" v-model="typedName" autocomplete="name" placeholder="Full name" data-testid="home-sign-name" />
      </div>
      <label class="flex items-start gap-2 text-sm t-text">
        <input v-model="agreed" type="checkbox" class="mt-1" data-testid="home-sign-agree" />
        <span>I have read this and agree. Typing my name is my signature.</span>
      </label>
      <p class="text-xs t-text-muted">We record the time, your IP address and your browser with your signature.</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="ghost" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Signing…" :disabled="!canSign" data-testid="home-sign-submit">Sign</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
