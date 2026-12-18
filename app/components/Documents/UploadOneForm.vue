<script setup lang="ts">
/**
 * DocumentsUploadOneForm — upload ONE document: title, category, status,
 * folder and the file. The upload page (`admin/documents/upload`) and the
 * Documents page's phone Upload sheet both use it (docs/plan-ux-rollout.md
 * W11.4), so there is one upload path: the file goes up through
 * `useDirectusFiles().upload`, the document is created as a draft, and
 * publishing goes through `/api/org/documents/publish`.
 *
 * On a phone the file is a native file input (no drop zone) whose `accept`
 * also takes images, so a photo of a paper notice can be uploaded as it is.
 * The upload passes a Vercel function (4.5 MB a request), so a photo over
 * 4 MB, or a HEIC, is redrawn as a JPEG that fits first, and any other file
 * over 4 MB is refused before it is sent (fitForUpload).
 */
import { toast } from "vue-sonner";
import { useDropZone } from "@vueuse/core";
import type { HoaDocumentCategory } from "#core/types/directus";
import { PHOTO_UPLOAD_MAX_BYTES, PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";

const props = defineProps<{
  /** The folder to upload into; the org's root folder when empty. */
  initialFolder?: string | null;
  /** The form's id, so a sheet's footer button can submit it. */
  formId?: string;
  /** Hide the form's own submit button (a sheet puts it in its footer). */
  hideSubmit?: boolean;
}>();
const emit = defineEmits<{ done: [documentId: string | null] }>();

const { create: createDocument, update: updateDocument } = useDirectusItems("hoa_documents");
const { list: listCategories } = useDirectusItems("hoa_document_categories");
const { upload: uploadFile } = useDirectusFiles();
// Before the await: a sheet's footer reads it, and defineExpose must not follow an await.
const saving = useSaving();
defineExpose({ loading: saving.active });
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const folderComposable = useDirectusFolders();
const phone = usePhoneLayout();

/** What a phone may pick: documents, plus images (a photographed notice). */
const DESK_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx";
const PHONE_ACCEPT = `${DESK_ACCEPT},application/pdf,image/*`;

const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);
// Extract folder ID whether folder is a string or object
const orgFolder = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === "string" ? folder : folder.id;
});
const subfolders = ref<any[]>([]);
const documentCategories = ref<HoaDocumentCategory[]>([]);

// Form state - must be declared before watchers that reference it
const form = reactive({
  title: "",
  document_category: "" as string,
  status: "draft",
  file: null as File | null,
  folder: "" as string,
});

// Load document categories for the organization
const loadCategories = async () => {
  if (!orgId.value) return;

  try {
    const result = await listCategories({
      fields: ["id", "name", "slug", "icon"],
      filter: {
        organization: { _eq: orgId.value },
        status: { _eq: "published" },
      },
      sort: ["sort", "name"],
    });
    documentCategories.value = (result || []) as HoaDocumentCategory[];

    // Set default category if available and not already set
    if (documentCategories.value.length > 0 && !form.document_category) {
      form.document_category = documentCategories.value[0]!.id;
    }
  } catch (error) {
    console.error("Failed to load categories:", error);
  }
};

watch(orgId, loadCategories, { immediate: true });

/** Flatten the nested folder tree into a flat array with indentation info. */
const flattenFolders = (folders: any[], level = 0): any[] => {
  const result: any[] = [];
  for (const folder of folders) {
    result.push({ id: folder.id, name: folder.name, level });
    if (folder.children && folder.children.length > 0) {
      result.push(...flattenFolders(folder.children, level + 1));
    }
  }
  return result;
};

// Load all nested subfolders when the org folder is known; default the folder
// to the org's root when none was chosen.
watch(
  orgFolder,
  async (newFolder) => {
    if (newFolder) {
      if (!form.folder) form.folder = newFolder;
      try {
        const folderTree = await folderComposable.getTree(newFolder);
        subfolders.value = flattenFolders(folderTree);
      } catch (error) {
        console.error("Failed to fetch subfolders:", error);
        subfolders.value = [];
      }
    }
  },
  { immediate: true },
);

// A folder handed in (the page's ?folderId, the open folder on a phone) wins.
watch(
  () => props.initialFolder,
  (id) => {
    if (id) form.folder = id;
  },
  { immediate: true },
);


// Drag and drop setup (the desk's drop zone)
const dropZoneRef = ref<HTMLElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const PHOTO_FIT = { maxBytes: PHOTO_UPLOAD_MAX_BYTES, types: WEB_PHOTO_TYPES };
/** A photo being redrawn to fit (fitForUpload). */
const preparing = ref(false);

async function takeFile(picked: File) {
  // A photo over 4 MB is redrawn to fit; any other file over it is refused here.
  const out = await fitForUpload(picked, { ...PHOTO_FIT, preparing });
  if (out.error) {
    toast.error(out.error);
    return;
  }
  const file = out.file;
  form.file = file;
  if (!form.title) form.title = picked.name.replace(/\.[^/.]+$/, "");
  toast.success(`File "${file.name}" ready to upload`);
}

const { isOverDropZone } = useDropZone(dropZoneRef, {
  onDrop: (files) => {
    if (files && files.length > 0) void takeFile(files[0]!);
  },
});

const handleFileChange = (event: Event) => {
  const target = event.target as HTMLInputElement;
  if (target.files && target.files[0]) void takeFile(target.files[0]);
};

const triggerFileInput = () => {
  fileInputRef.value?.click();
};

// The document made by an upload whose publish was refused: pressing Upload
// again publishes that one instead of making a second.
const unpublished = ref<{ id: string; file: File } | null>(null);

const handleSubmit = async () => {
  if (preparing.value) return;
  if (!form.file || !form.title) {
    toast.error("Please fill all required fields");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  const file = form.file;
  await saving.run(async () => {
    const kept = unpublished.value?.file === file ? unpublished.value : null;
    try {
      const selectedFolder = form.folder || orgFolder.value;
      let documentId = kept?.id ?? null;
      if (documentId) {
        await updateDocument(documentId, {
          title: form.title,
          document_category: form.document_category || null,
          folder: selectedFolder || null,
        });
      } else {
        const fileResult = (await uploadFile(file, {
          title: form.title,
          folder: selectedFolder || undefined,
        })) as any;

        // Always created as a draft. Publishing is a decision the community's
        // ledger records, and `/api/org/documents/publish` is the one place that
        // makes it — see core/server/api/org/documents/publish.post.ts.
        const created = (await createDocument({
          title: form.title,
          document_category: form.document_category || null,
          status: "draft",
          organization: orgId.value,
          file: fileResult.id,
          folder: selectedFolder || null,
          date_published: null,
          sort: 0,
        })) as any;
        documentId = created?.id ?? null;
        if (documentId) unpublished.value = { id: documentId, file };
      }

      if (form.status === "published" && documentId) {
        await $fetch("/api/org/documents/publish", {
          method: "POST",
          body: { orgId: orgId.value, documentId },
        });
      }
      unpublished.value = null;

      toast.success("Document uploaded successfully");
      emit("done", documentId);
    } catch (error) {
      console.error(error);
      toast.error(unpublished.value ? "Uploaded, but publishing failed. It is saved as a draft: publish it from Drafts on the Documents page." : "Failed to upload document");
    }
  });
};

</script>

<template>
  <form :id="formId" :ref="saving.root" class="space-y-4" data-testid="documents-upload-one" @submit.prevent="handleSubmit">
    <!-- The file first on a phone: it names the document. -->
    <div v-if="phone">
      <label for="documents-upload-file" class="text-sm font-medium mb-2 block">File *</label>
      <input
        id="documents-upload-file"
        type="file"
        :accept="PHONE_ACCEPT"
        class="block w-full text-sm t-text-secondary file:mr-3 file:rounded-md file:border file:px-3 file:py-2"
        data-testid="documents-upload-input"
        @change="handleFileChange"
      />
      <p v-if="preparing" class="type-meta mt-1" role="status" data-testid="documents-upload-preparing">{{ PREPARING_PHOTO }}</p>
      <p v-else-if="form.file" class="type-meta mt-1">
        {{ form.file.name }} ({{ (form.file.size / 1024 / 1024).toFixed(2) }} MB)
      </p>
      <p v-else class="type-meta mt-1">A PDF, Word or Excel file, or a photo.</p>
    </div>

    <div>
      <label class="text-sm font-medium mb-2 block">Title *</label>
      <AppInput v-model="form.title" placeholder="Document title" />
    </div>

    <div>
      <label class="text-sm font-medium mb-2 block">Category</label>
      <select
        v-if="documentCategories.length > 0"
        v-model="form.document_category"
        class="w-full p-2 border rounded"
      >
        <option value="">No Category</option>
        <option
          v-for="cat in documentCategories"
          :key="cat.id"
          :value="cat.id"
        >
          {{ cat.name }}
        </option>
      </select>
      <p v-else class="text-sm t-text-muted p-2 border rounded t-bg-subtle">
        No categories available.
        <NuxtLink to="/documents" class="text-primary hover:underline">
          Create categories
        </NuxtLink>
        first.
      </p>
    </div>

    <div>
      <label class="text-sm font-medium mb-2 block">Status *</label>
      <select v-model="form.status" class="w-full p-2 border rounded">
        <option value="draft">Draft</option>
        <option value="published">Published</option>
      </select>
    </div>

    <div v-if="orgFolder">
      <label class="text-sm font-medium mb-2 block">Folder *</label>
      <select v-model="form.folder" class="w-full p-2 border rounded">
        <option :value="orgFolder">{{ organization?.name }} (Root)</option>
        <option v-for="folder in subfolders" :key="folder.id" :value="folder.id">
          {{ '├─ '.repeat(folder.level) }}{{ folder.name }}
        </option>
      </select>
    </div>

    <!-- Dropbox-style drag-and-drop zone (the desk) -->
    <div v-if="!phone">
      <label class="text-sm font-medium mb-2 block">File *</label>
      <div
        ref="dropZoneRef"
        class="relative border-2 border-dashed rounded-lg p-8 text-center transition-all duration-200 cursor-pointer hover:border-primary/60 hover:bg-primary/5"
        :class="{
          'border-primary bg-primary/10': isOverDropZone,
          // Layered t-bg-subtle, so the hover:bg-primary/5 above shows.
          't-border bg-[var(--theme-bg-tertiary)]': !isOverDropZone,
        }"
        @click="triggerFileInput"
      >
        <div class="flex flex-col items-center gap-3">
          <div
            class="w-16 h-16 rounded-full flex items-center justify-center transition-colors"
            :class="{
              'bg-primary/15': isOverDropZone,
              't-bg-alt': !isOverDropZone,
            }"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              class="h-8 w-8"
              :class="{
                'text-primary': isOverDropZone,
                't-text-secondary': !isOverDropZone,
              }"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
          </div>

          <div>
            <p class="text-lg font-medium t-text">
              {{ isOverDropZone ? 'Drop your file here' : 'Drag and drop your file here' }}
            </p>
            <p class="text-sm t-text-muted mt-1">
              or click to browse
            </p>
          </div>

          <div v-if="form.file" class="mt-2 p-3 bg-success/10 border border-success/30 rounded-lg">
            <div class="flex items-center gap-2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-5 w-5 text-success"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span class="text-sm font-medium text-success">
                {{ form.file.name }}
              </span>
              <span class="text-xs text-success">
                ({{ (form.file.size / 1024 / 1024).toFixed(2) }} MB)
              </span>
            </div>
          </div>

          <p class="text-xs t-text-muted mt-2">
            Accepted: PDF, Word, Excel, 4 MB each
          </p>
        </div>

        <input
          ref="fileInputRef"
          type="file"
          @change="handleFileChange"
          class="hidden"
          :accept="DESK_ACCEPT"
        />
      </div>
    </div>

    <p v-if="preparing && !phone" class="type-meta" role="status">{{ PREPARING_PHOTO }}</p>
    <AppButton v-if="!hideSubmit" type="submit" :saving="saving.is()" saving-label="Uploading…" :disabled="preparing" class="w-full">
      Upload Document
    </AppButton>
  </form>
</template>
