<script setup lang="ts">
// Attach files to a support message. Each file uploads on its own as soon as
// it's chosen (POST /api/support/attachments: a Vercel function body tops out at
// 4.5 MB), and the parent sends the ids with the message. A photo over the 4 MB
// cap is redrawn smaller here first (fitPhoto), so a phone picture still fits.
import { toast } from "vue-sonner";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_MESSAGE,
  INLINE_ATTACHMENT_TYPES,
  attachmentProblem,
  attachmentType,
  formatBytes,
  type SupportAttachment,
} from "#core/shared/support/attachments";
import { PREPARING_PHOTO, fitPhoto, needsFit } from "#core/app/utils/photo-upload";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ disabled?: boolean }>();
const files = defineModel<SupportAttachment[]>({ default: () => [] });
const uploading = defineModel<boolean>("uploading", { default: false });

const input = ref<HTMLInputElement | null>(null);
const pending = ref<string[]>([]);
/** Photos being redrawn to fit (fitPhoto). */
const preparing = ref(0);
const room = computed(() => ATTACHMENTS_PER_MESSAGE - files.value.length - pending.value.length);

async function prepare(file: File): Promise<File | null> {
  const type = attachmentType(file.name)?.type;
  const fitOpts = { maxBytes: ATTACHMENT_MAX_BYTES, types: [...INLINE_ATTACHMENT_TYPES] };
  if (type && needsFit({ name: file.name, type, size: file.size }, fitOpts)) {
    preparing.value++;
    try {
      const fit = await fitPhoto(file, fitOpts);
      if (fit.status === "resized") return fit.file;
      if (file.size > ATTACHMENT_MAX_BYTES) {
        toast.error(`${file.name} is over 4 MB and couldn't be made smaller. Send a smaller copy.`);
        return null;
      }
    } finally {
      preparing.value--;
    }
  }
  const problem = attachmentProblem(file);
  if (problem) {
    toast.error(problem);
    return null;
  }
  return file;
}

async function add(list: FileList | null) {
  const chosen = [...(list ?? [])];
  if (input.value) input.value.value = "";
  if (chosen.length > room.value) toast.error(`Attach up to ${ATTACHMENTS_PER_MESSAGE} files to one message.`);
  for (const file of chosen.slice(0, Math.max(0, room.value))) {
    pending.value.push(file.name);
    uploading.value = true;
    try {
      const ready = await prepare(file);
      if (!ready) continue;
      const form = new FormData();
      form.append("file", ready, ready.name);
      const saved = await $fetch<SupportAttachment>("/api/support/attachments", { method: "POST", body: form });
      files.value = [...files.value, saved];
    } catch (e: any) {
      toast.error(failureReason(e, `${file.name} didn't upload.`));
    } finally {
      pending.value.splice(pending.value.indexOf(file.name), 1);
      uploading.value = pending.value.length > 0;
    }
  }
}

function remove(id: string) {
  files.value = files.value.filter((f) => f.id !== id);
}
</script>

<template>
  <div class="space-y-2">
    <ul v-if="files.length || pending.length" class="flex flex-wrap gap-2">
      <li v-for="f in files" :key="f.id" class="flex items-center gap-1.5 rounded-full border border-[var(--theme-border-primary)] py-1 pl-3 pr-1 type-micro t-text">
        <Icon name="lucide:paperclip" class="size-3.5 t-text-muted" />
        <span class="max-w-[12rem] truncate">{{ f.name }}</span>
        <span class="t-text-muted">{{ formatBytes(f.size) }}</span>
        <AppButton type="button" variant="ghost" size="icon-sm" :aria-label="`Remove ${f.name}`" :disabled="props.disabled" @click="remove(f.id)">
          <Icon name="lucide:x" class="size-3.5" />
        </AppButton>
      </li>
      <li v-for="(name, i) in pending" :key="`p-${i}`" class="flex items-center gap-1.5 rounded-full border border-dashed border-[var(--theme-border-primary)] px-3 py-1 type-micro t-text-muted">
        <Icon name="lucide:loader-circle" class="size-3.5 animate-spin" />
        <span class="max-w-[12rem] truncate">{{ name }}</span>
      </li>
      <li v-if="preparing" class="type-micro t-text-muted self-center" role="status">{{ PREPARING_PHOTO }}</li>
    </ul>
    <input ref="input" type="file" multiple :accept="ATTACHMENT_ACCEPT" class="sr-only" tabindex="-1" @change="add(($event.target as HTMLInputElement).files)" />
    <AppButton type="button" variant="ghost" size="sm" :disabled="props.disabled || room <= 0" @click="input?.click()">
      <Icon name="lucide:paperclip" class="size-4" />
      Attach files
    </AppButton>
    <p class="type-micro t-text-muted">Images, PDFs, text, Word or Excel · up to {{ ATTACHMENTS_PER_MESSAGE }}, 4 MB each</p>
  </div>
</template>
