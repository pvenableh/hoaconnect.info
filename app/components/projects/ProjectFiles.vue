<script setup lang="ts">
// A project's files: add (button or drop), open, remove. Each file uploads as
// soon as it is picked and opens through the asset proxy, for whoever works on
// projects (core/server/utils/project-files.ts).
import { toast } from "vue-sonner";
import { MAX_PROJECT_FILES, PROJECT_FILE_ACCEPT, projectFileOut, type ProjectFile } from "#core/shared/projects/files";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";
import { formatBytes } from "#core/shared/support/attachments";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ projectId: string; orgId: string; files?: unknown[] | null }>();
const emit = defineEmits<{ changed: [] }>();

const { confirm } = useConfirm();
const saving = useSaving();
const input = ref<HTMLInputElement | null>(null);
const preparing = ref(false);
// Nothing to drag from on a phone.
const phone = usePhoneLayout();

const rows = computed(() => (props.files ?? []).map(projectFileOut).filter((f): f is ProjectFile => !!f));
const room = computed(() => Math.max(0, MAX_PROJECT_FILES - rows.value.length));

function onPicked(e: Event) {
  const el = e.target as HTMLInputElement;
  const picked = Array.from(el.files ?? []);
  el.value = "";
  void add(picked);
}

async function add(picked: File[]) {
  if (!picked.length) return;
  await saving.run("add", async () => {
    if (picked.length > room.value) toast.error(`A project holds ${MAX_PROJECT_FILES} files at most.`);
    let added = 0;
    // One at a time, so one refused file doesn't stop the rest.
    for (const f of picked.slice(0, room.value)) {
      const ready = await fitForUpload(f, { types: WEB_PHOTO_TYPES, preparing });
      if (!ready.file) {
        toast.error(`${f.name}: ${ready.error}`);
        continue;
      }
      const body = new FormData();
      body.append("orgId", props.orgId);
      body.append("file", ready.file, ready.file.name);
      try {
        await $fetch(`/api/org/projects/${props.projectId}/files`, { method: "POST", body });
        added++;
      } catch (err) {
        toast.error(`${f.name}: ${failureReason(err, "Couldn't add the file")}`);
      }
    }
    if (!added) return;
    toast.success(added === 1 ? "File added" : `${added} files added`);
    emit("changed");
  });
}

async function removeFile(f: ProjectFile) {
  const name = f.filename || "this file";
  if (!(await confirm({ title: `Remove "${name}"?`, body: "It is deleted from this project.", confirmLabel: "Remove", destructive: true }))) return;
  await saving.run(f.id, async () => {
    try {
      await $fetch(`/api/org/projects/${props.projectId}/files/${f.id}`, { method: "DELETE", query: { orgId: props.orgId } });
      emit("changed");
    } catch (err) {
      toast.error(failureReason(err, "Couldn't remove the file"));
    }
  });
}
</script>

<template>
  <div class="ios-card" data-testid="project-files">
  <AppDropTarget :accepts="['Files']" :disabled="saving.active.value || !room" @files="add">
    <div :ref="saving.root" class="p-5 space-y-4">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <p class="text-sm t-text-muted">
          PDFs and photos, up to 4 MB each. Only people who work on projects can open them.
        </p>
        <input
          ref="input"
          type="file"
          multiple
          :accept="PROJECT_FILE_ACCEPT"
          class="sr-only"
          tabindex="-1"
          aria-label="Add files to this project"
          data-testid="project-file-input"
          @change="onPicked"
        />
        <AppButton
          type="button"
          size="sm"
          :saving="saving.is('add')"
          :saving-label="preparing ? PREPARING_PHOTO : 'Uploading…'"
          :disabled="!room"
          data-testid="project-file-add"
          @click="input?.click()"
        >
          <Icon name="lucide:paperclip" class="mr-1.5 h-4 w-4" aria-hidden="true" />{{ room ? "Add Files" : `At most ${MAX_PROJECT_FILES} files` }}
        </AppButton>
      </div>

      <AppEmptyState
        v-if="!rows.length"
        size="sm"
        icon="lucide:paperclip"
        title="No files yet"
        :description="`Keep bids, contracts, plans and photos with the project.${phone ? '' : ' Add them here, or drag them in.'}`"
      />
      <ul v-else class="divide-y divide-[var(--theme-border-light)]" data-testid="project-file-list">
        <li v-for="f in rows" :key="f.id" class="flex items-center gap-3 py-2" :data-file-id="f.id">
          <img v-if="f.isImage" :src="`${f.url}?width=80&height=80&fit=cover`" alt="" class="h-10 w-10 shrink-0 rounded-md object-cover" />
          <span v-else class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md t-bg-subtle">
            <Icon name="lucide:file-text" class="h-5 w-5 t-text-muted" aria-hidden="true" />
          </span>
          <!-- A phone gives the name two lines, with the size under it: bids often start alike. -->
          <span class="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
            <a :href="f.url" target="_blank" rel="noopener" class="min-w-0 text-sm t-text line-clamp-2 break-words hover:underline sm:line-clamp-1 sm:flex-1">{{ f.filename || "File" }}</a>
            <span v-if="f.filesize" class="shrink-0 text-xs t-text-muted tabular-nums">{{ formatBytes(f.filesize) }}</span>
          </span>
          <AppButton type="button" size="icon" variant="ghost" :saving="saving.is(f.id)" :aria-label="`Remove ${f.filename || 'file'}`" @click="removeFile(f)">
            <Icon name="lucide:x" class="h-4 w-4" aria-hidden="true" />
          </AppButton>
        </li>
      </ul>
    </div>
  </AppDropTarget>
  </div>
</template>
