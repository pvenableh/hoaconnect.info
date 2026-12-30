<script setup lang="ts">
import { toast } from "vue-sonner";
import { useDropZone } from "@vueuse/core";
import type { HoaDocumentCategory } from "#core/types/directus";
import { failureReason } from "#core/shared/failure-reason";
import { FILE_TOO_BIG, PHOTO_UPLOAD_MAX_BYTES, PREPARING_PHOTO, fitForUpload, isPhoto, needsFit } from "#core/app/utils/photo-upload";

interface QueuedFile {
  id: string;
  file: File;
  title: string;
  status: "pending" | "uploading" | "success" | "error";
  /** A large photo being redrawn smaller before it is sent. */
  preparing?: boolean;
  errorMessage?: string;
}

interface Props {
  initialFolder?: string | null;
}

const props = withDefaults(defineProps<Props>(), {
  initialFolder: null,
});

const emit = defineEmits<{
  (e: "complete"): void;
  (e: "close"): void;
}>();

const { create: createDocument } = useDirectusItems("hoa_documents");
const { list: listCategories, create: createCategory } = useDirectusItems("hoa_document_categories");
const { upload: uploadFile } = useDirectusFiles();
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const folderComposable = useDirectusFolders();

const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);
const orgFolder = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === "string" ? folder : folder.id;
});

// Form state
const selectedCategory = ref<string>("");
const selectedFolder = ref<string>("");
const documentStatus = ref<"draft" | "published">("draft");

// New category creation state
const showNewCategoryInput = ref(false);
const newCategoryName = ref("");

// File queue
const fileQueue = ref<QueuedFile[]>([]);
const saving = useSaving();
const isUploading = computed(() => saving.is("upload"));
const uploadProgress = ref({ current: 0, total: 0 });

// Categories and folders
const documentCategories = ref<HoaDocumentCategory[]>([]);
const subfolders = ref<any[]>([]);

// Drag and drop setup
const dropZoneRef = ref<HTMLElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const { isOverDropZone } = useDropZone(dropZoneRef, {
  onDrop: (files) => {
    if (files && files.length > 0) {
      addFilesToQueue(Array.from(files));
    }
  },
});

/**
 * Generate a clean title from filename
 */
const generateTitle = (filename: string): string => {
  return filename
    .replace(/\.[^/.]+$/, "") // Remove extension
    .replace(/[-_]/g, " ") // Replace dashes and underscores with spaces
    .replace(/\s+/g, " ") // Normalize multiple spaces
    .trim();
};

/**
 * Add files to the upload queue
 */
const addFilesToQueue = (picked: File[]) => {
  // One upload is one Vercel request (4.5 MB): a file over 4 MB is refused here, not at the host.
  // A photo over it is kept: it is redrawn smaller when its turn comes.
  const isTooBig = (f: File) => f.size > PHOTO_UPLOAD_MAX_BYTES && !isPhoto(f);
  const tooBig = picked.filter(isTooBig);
  for (const f of tooBig.slice(0, 3)) toast.error(`${f.name}: ${FILE_TOO_BIG}`);
  if (tooBig.length > 3) toast.error(`${tooBig.length - 3} more files are over 4 MB.`);
  const files = picked.filter((f) => !isTooBig(f));
  if (!files.length) return;
  const newFiles: QueuedFile[] = files.map((file) => ({
    id: crypto.randomUUID(),
    file,
    title: generateTitle(file.name),
    status: "pending" as const,
  }));

  fileQueue.value = [...fileQueue.value, ...newFiles];
  toast.success(`${files.length} file${files.length > 1 ? "s" : ""} added to queue`);
};

/**
 * Remove a file from the queue
 */
const removeFromQueue = (id: string) => {
  fileQueue.value = fileQueue.value.filter((f) => f.id !== id);
};

/**
 * Update a file's title
 */
const updateTitle = (id: string, newTitle: string) => {
  const file = fileQueue.value.find((f) => f.id === id);
  if (file) {
    file.title = newTitle;
  }
};

/**
 * Clear all files from queue
 */
const clearQueue = () => {
  fileQueue.value = [];
};

/**
 * Handle file input change
 */
const handleFileChange = (event: Event) => {
  const target = event.target as HTMLInputElement;
  if (target.files && target.files.length > 0) {
    addFilesToQueue(Array.from(target.files));
    target.value = ""; // Reset input
  }
};

const triggerFileInput = () => {
  fileInputRef.value?.click();
};

/**
 * Upload all files in the queue
 */
const uploadAll = async () => {
  if (fileQueue.value.length === 0) {
    toast.error("No files to upload");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  const organizationId = orgId.value;
  await saving.run("upload", () => uploadQueue(organizationId));
};

const uploadQueue = async (organizationId: string) => {
  uploadProgress.value = { current: 0, total: fileQueue.value.length };

  const targetFolder = selectedFolder.value || orgFolder.value;
  let successCount = 0;
  let errorCount = 0;
  const createdIds: string[] = [];

  for (const f of fileQueue.value) {
    if (f.status === "success") uploadProgress.value.current++;
    else f.status = "pending";
  }

  // Asked again each time: a file dropped in meanwhile is uploaded too.
  let queuedFile: QueuedFile | undefined;
  while ((queuedFile = fileQueue.value.find((f) => f.status === "pending"))) {
    uploadProgress.value.total = fileQueue.value.length;
    queuedFile.status = "uploading";

    try {
      // A photo over 4 MB is redrawn smaller first; the row says so meanwhile.
      if (needsFit(queuedFile.file)) {
        queuedFile.preparing = true;
        let ready: Awaited<ReturnType<typeof fitForUpload>>;
        try {
          ready = await fitForUpload(queuedFile.file);
        } finally {
          queuedFile.preparing = false;
        }
        if (ready.error !== undefined) throw new Error(ready.error);
        queuedFile.file = ready.file;
      }

      // Upload the file
      const fileResult = (await uploadFile(queuedFile.file, {
        title: queuedFile.title,
        folder: targetFolder || undefined,
      })) as any;

      // Create the document entry — always as a draft. The publish call below
      // is what makes it readable by the community, and what records that in
      // the ledger; see core/server/api/org/documents/publish.post.ts.
      const created = (await createDocument({
        title: queuedFile.title,
        document_category: selectedCategory.value || null,
        status: "draft",
        organization: organizationId,
        file: fileResult.id,
        folder: targetFolder || null,
        date_published: null,
        sort: 0,
      })) as any;

      if (created?.id) createdIds.push(String(created.id));

      queuedFile.status = "success";
      successCount++;
    } catch (error: any) {
      queuedFile.status = "error";
      // The upload throws the route's reason; the document create throws a
      // raw FetchError, whose reason is in its body.
      queuedFile.errorMessage = failureReason(error, "Upload failed");
      errorCount++;
    }

    uploadProgress.value.current++;
  }

  // Publish in ONE call rather than one per file: a batch of twelve documents
  // is one act by one person, and the route writes a ledger entry per document
  // either way. A publish failure leaves drafts — recoverable, and invisible to
  // the community until someone means them to be visible.
  if (documentStatus.value === "published" && createdIds.length) {
    try {
      await $fetch("/api/org/documents/publish", {
        method: "POST",
        body: { orgId: organizationId, documentIds: createdIds },
      });
    } catch (error: any) {
      console.error("Failed to publish uploaded documents:", error);
      toast.error("Uploaded, but publishing failed — the documents are saved as drafts.");
    }
  }

  // Show summary toast
  if (errorCount === 0) {
    toast.success(`All ${successCount} documents uploaded successfully!`);
    // Clear successful uploads and emit complete
    setTimeout(() => {
      // Files dropped in since stay in the queue, with the sheet open.
      if (pendingCount.value === 0) emit("complete");
    }, 500);
  } else if (successCount > 0) {
    toast.warning(`${successCount} uploaded, ${errorCount} failed. Check errors below.`);
  } else {
    toast.error(`All ${errorCount} uploads failed`);
  }
};

/**
 * Retry failed uploads
 */
const retryFailed = () => {
  fileQueue.value.forEach((f) => {
    if (f.status === "error") {
      f.status = "pending";
      f.errorMessage = undefined;
    }
  });
  uploadAll();
};

/**
 * Get file type icon
 */
const getFileIcon = (filename: string): string => {
  const ext = filename.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "pdf":
      return "heroicons:document-text";
    case "doc":
    case "docx":
      return "heroicons:document";
    case "xls":
    case "xlsx":
      return "heroicons:table-cells";
    default:
      return "heroicons:paper-clip";
  }
};

/**
 * Format file size
 */
const formatSize = (bytes: number): string => {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
};

/**
 * Flatten nested folder tree
 */
const flattenFolders = (folders: any[], level = 0): any[] => {
  const result: any[] = [];
  for (const folder of folders) {
    result.push({ id: folder.id, name: folder.name, level });
    if (folder.children?.length > 0) {
      result.push(...flattenFolders(folder.children, level + 1));
    }
  }
  return result;
};

// Load categories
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
  } catch (error) {
    console.error("Failed to load categories:", error);
  }
};

// Create a new category
const handleCreateCategory = async () => {
  if (!newCategoryName.value.trim()) {
    toast.error("Please enter a category name");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  await saving.run("category", async () => {
    try {
      // Generate slug from name
      const slug = newCategoryName.value.trim().toLowerCase().replace(/\s+/g, "_");

      const newCategory = await createCategory({
        name: newCategoryName.value.trim(),
        slug,
        status: "published",
        organization: orgId.value,
        sort: documentCategories.value.length,
      }) as HoaDocumentCategory;

      // Add to local list and select it
      documentCategories.value.push(newCategory);
      selectedCategory.value = newCategory.id;

      // Reset form
      newCategoryName.value = "";
      showNewCategoryInput.value = false;
      toast.success("Category created successfully");
    } catch (error: any) {
      console.error("Failed to create category:", error);
      toast.error(failureReason(error, "Failed to create category"));
    }
  });
};

// Load folders
watch(
  orgFolder,
  async (newFolder) => {
    if (newFolder) {
      // Use initialFolder if provided, otherwise default to org root folder
      selectedFolder.value = props.initialFolder || newFolder;
      try {
        const folderTree = await folderComposable.getTree(newFolder);
        subfolders.value = flattenFolders(folderTree);
      } catch (error) {
        console.error("Failed to fetch subfolders:", error);
        subfolders.value = [];
      }
    }
  },
  { immediate: true }
);

// Update selected folder when initialFolder prop changes
watch(
  () => props.initialFolder,
  (newInitialFolder) => {
    if (newInitialFolder) {
      selectedFolder.value = newInitialFolder;
    } else if (orgFolder.value) {
      selectedFolder.value = orgFolder.value;
    }
  },
  { immediate: true }
);

// Load categories on mount
watch(orgId, () => loadCategories(), { immediate: true });

// Computed properties
const pendingCount = computed(
  () => fileQueue.value.filter((f) => f.status === "pending").length
);
const successCount = computed(
  () => fileQueue.value.filter((f) => f.status === "success").length
);
const errorCount = computed(
  () => fileQueue.value.filter((f) => f.status === "error").length
);
const hasErrors = computed(() => errorCount.value > 0);
const allComplete = computed(
  () => fileQueue.value.length > 0 && pendingCount.value === 0 && !isUploading.value
);
</script>

<template>
  <!-- A form so the sheet's ⌘↩ and Enter in a title field upload the queue. -->
  <form :ref="saving.root" class="space-y-6" novalidate @submit.prevent="uploadAll">
    <!-- Drop Zone -->
    <div
      ref="dropZoneRef"
      class="relative border-2 border-dashed rounded-xl p-8 text-center transition-all duration-200 cursor-pointer"
      :class="{
        'border-primary bg-primary/10 scale-[1.02]': isOverDropZone,
        // The layered form of t-bg-subtle: the unlayered class would beat
        // hover:bg-primary/5 and the hover tint would never show.
        't-border bg-[var(--theme-bg-tertiary)] hover:border-primary/50 hover:bg-primary/5':
          !isOverDropZone,
      }"
      @click="triggerFileInput"
    >
      <div class="flex flex-col items-center gap-4">
        <div
          class="w-20 h-20 rounded-full flex items-center justify-center transition-all duration-200"
          :class="{
            'bg-primary/15 scale-110': isOverDropZone,
            't-bg-subtle': !isOverDropZone,
          }"
        >
          <Icon
            name="heroicons:cloud-arrow-up"
            class="h-10 w-10 transition-colors"
            :class="{
              'text-primary': isOverDropZone,
              't-text-muted': !isOverDropZone,
            }"
          />
        </div>

        <div>
          <p class="text-xl font-semibold t-text-secondary">
            {{ isOverDropZone ? "Drop files here" : "Drag and drop files here" }}
          </p>
          <p class="text-sm t-text-muted mt-1">
            or <span class="text-primary font-medium">click to browse</span>
          </p>
        </div>

        <p class="text-xs t-text-muted">PDF, Word, Excel files accepted, 4 MB each</p>
      </div>

      <input
        ref="fileInputRef"
        type="file"
        multiple
        @change="handleFileChange"
        class="hidden"
        accept=".pdf,.doc,.docx,.xls,.xlsx"
      />
    </div>

    <!-- Options Row -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div>
        <label class="text-sm font-medium mb-2 block t-text-secondary">Category</label>
        <!-- Fixed height container to prevent layout jump -->
        <div class="min-h-[72px]">
          <!-- Category select mode -->
          <div v-if="!showNewCategoryInput" class="space-y-2">
            <select
              v-model="selectedCategory"
              class="w-full p-2.5 rounded-lg transition-all"
            >
              <option value="">No Category</option>
              <option v-for="cat in documentCategories" :key="cat.id" :value="cat.id">
                {{ cat.name }}
              </option>
            </select>
            <ActionButton
              link
              variant="primary"
              class="text-sm font-medium"
              icon="heroicons:plus"
              @click="showNewCategoryInput = true"
            >
              Create New Category
            </ActionButton>
          </div>
          <!-- New category input mode -->
          <div v-else class="space-y-2">
            <input
              v-model="newCategoryName"
              type="text"
              placeholder="Category name"
              class="glass-field w-full p-2.5 rounded-lg transition-all"
              @keydown.enter.prevent="handleCreateCategory"
            />
            <div class="flex gap-2">
              <AppButton
                class="flex-1"
                type="button"
                @click="handleCreateCategory"
                :saving="saving.is('category')"
                saving-label="Creating…"
                :disabled="!newCategoryName.trim()"
              >
                Create Category
              </AppButton>
              <AppButton
                variant="outline"
                type="button"
                @click="showNewCategoryInput = false; newCategoryName = ''"
              >
                Cancel
              </AppButton>
            </div>
          </div>
        </div>
      </div>

      <div>
        <label class="text-sm font-medium mb-2 block t-text-secondary">Folder</label>
        <select
          v-model="selectedFolder"
          class="w-full p-2.5 rounded-lg transition-all"
        >
          <option :value="orgFolder">{{ organization?.name }} (Root)</option>
          <option v-for="folder in subfolders" :key="folder.id" :value="folder.id">
            {{ "├─ ".repeat(folder.level) }}{{ folder.name }}
          </option>
        </select>
      </div>

      <div>
        <label class="text-sm font-medium mb-2 block t-text-secondary">Status</label>
        <select
          v-model="documentStatus"
          class="w-full p-2.5 rounded-lg transition-all"
        >
          <option value="draft">Draft (Review First)</option>
          <option value="published">Published (Visible to Members)</option>
        </select>
      </div>
    </div>

    <!-- File Queue -->
    <div v-if="fileQueue.length > 0" class="space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="font-semibold t-text-secondary">
          Files to Upload
          <span class="t-text-muted font-normal">({{ fileQueue.length }})</span>
        </h3>
        <AppButton
          v-if="!isUploading && pendingCount > 0"
          type="button"
          variant="ghost"
          size="sm"
          @click="clearQueue"
          class="t-text-muted hover:text-destructive"
        >
          Clear All
        </AppButton>
      </div>

      <!-- Progress Bar (when uploading) -->
      <div v-if="isUploading" class="t-bg-subtle rounded-full h-2 overflow-hidden">
        <div
          class="bg-primary h-full transition-all duration-300 ease-out"
          :style="{
            width: `${(uploadProgress.current / uploadProgress.total) * 100}%`,
          }"
        />
      </div>

      <!-- File List -->
      <div class="space-y-2 max-h-80 overflow-y-auto">
        <div
          v-for="queuedFile in fileQueue"
          :key="queuedFile.id"
          class="flex items-center gap-3 p-3 border rounded-lg transition-all duration-200"
          :class="{
            // t-bg-elevated is unlayered (theme.css), so it beats a Tailwind
            // bg-* on the same element: pending only, or the tints never show.
            't-bg-elevated t-border': queuedFile.status === 'pending',
            'border-primary/50 bg-primary/10': queuedFile.status === 'uploading',
            'border-success/50 bg-success/15': queuedFile.status === 'success',
            'border-destructive/50 bg-destructive/15': queuedFile.status === 'error',
          }"
        >
          <!-- File Icon -->
          <div
            class="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
            :class="{
              't-bg-subtle': queuedFile.status === 'pending',
              'bg-primary/15': queuedFile.status === 'uploading',
              'bg-success/15': queuedFile.status === 'success',
              'bg-destructive/15': queuedFile.status === 'error',
            }"
          >
            <!-- Spinner when uploading -->
            <Icon
              v-if="queuedFile.status === 'uploading'"
              name="heroicons:arrow-path"
              class="h-5 w-5 text-primary animate-spin"
            />
            <!-- Checkmark when success -->
            <Icon
              v-else-if="queuedFile.status === 'success'"
              name="heroicons:check"
              class="h-5 w-5 text-success"
            />
            <!-- X when error -->
            <Icon
              v-else-if="queuedFile.status === 'error'"
              name="heroicons:x-mark"
              class="h-5 w-5 text-destructive"
            />
            <!-- File icon when pending -->
            <Icon
              v-else
              :name="getFileIcon(queuedFile.file.name)"
              class="h-5 w-5 t-text-muted"
            />
          </div>

          <!-- File Info -->
          <div class="flex-1 min-w-0">
            <input
              v-if="queuedFile.status === 'pending'"
              v-model="queuedFile.title"
              class="w-full font-medium t-text-secondary bg-transparent border-b border-transparent hover:border-[var(--theme-border-primary)] focus:border-[var(--theme-accent-primary)] focus:outline-none transition-colors"
              @click.stop
            />
            <p v-else class="font-medium t-text-secondary truncate">
              {{ queuedFile.title }}
            </p>
            <p class="text-xs t-text-muted truncate">
              {{ queuedFile.file.name }} · {{ formatSize(queuedFile.file.size) }}
            </p>
            <p v-if="queuedFile.preparing" class="text-xs t-text-muted mt-0.5" role="status">
              {{ PREPARING_PHOTO }}
            </p>
            <p v-if="queuedFile.errorMessage" class="text-xs text-destructive mt-0.5">
              {{ queuedFile.errorMessage }}
            </p>
          </div>

          <!-- Remove Button -->
          <AppButton
            variant="ghost"
            size="icon-sm"
            class="t-text-muted hover:text-destructive hover:bg-destructive/15"
            v-if="queuedFile.status === 'pending' || queuedFile.status === 'error'"
            type="button"
            :aria-label="`Remove ${queuedFile.title}`"
            @click.stop="removeFromQueue(queuedFile.id)"
          >
            <Icon name="heroicons:x-mark" class="h-5 w-5" />
          </AppButton>
        </div>
      </div>

      <!-- Summary Stats -->
      <div
        v-if="allComplete"
        class="flex items-center gap-4 p-3 t-bg-subtle rounded-lg text-sm"
      >
        <span v-if="successCount > 0" class="text-success font-medium">
          {{ successCount }} uploaded
        </span>
        <span v-if="errorCount > 0" class="text-destructive font-medium">
          {{ errorCount }} failed
        </span>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-else
      class="text-center py-8 t-text-muted"
    >
      <p>No files selected yet</p>
    </div>

    <!-- Action Buttons -->
    <div class="flex items-center justify-between pt-4 border-t">
      <AppButton type="button" variant="outline" @click="emit('close')">
        {{ allComplete && !hasErrors ? "Done" : "Cancel" }}
      </AppButton>

      <div class="flex gap-2">
        <AppButton
          v-if="hasErrors && !isUploading"
          type="button"
          variant="outline"
          @click="retryFailed"
        >
          <Icon name="heroicons:arrow-path" class="h-4 w-4 mr-2" />
          Retry Failed
        </AppButton>

        <AppButton
          type="submit"
          :saving="isUploading"
          :saving-label="`Uploading ${uploadProgress.current}/${uploadProgress.total}…`"
          :disabled="fileQueue.length === 0 || (allComplete && !hasErrors)"
        >
          <Icon name="heroicons:cloud-arrow-up" class="h-4 w-4 mr-2" />
          {{ `Upload ${pendingCount} File${pendingCount !== 1 ? "s" : ""}` }}
        </AppButton>
      </div>
    </div>
  </form>
</template>
