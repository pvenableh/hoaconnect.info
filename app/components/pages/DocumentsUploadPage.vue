<script setup lang="ts">
import { toast } from "vue-sonner";
import { useDropZone } from "@vueuse/core";
import type { HoaDocumentCategory } from "#core/types/directus";

const { create: createDocument } = useDirectusItems("hoa_documents");
const { list: listCategories } = useDirectusItems("hoa_document_categories");
const { upload: uploadFile } = useDirectusFiles();
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const folderComposable = useDirectusFolders();
const route = useRoute();
const { navigateToOrg, buildOrgPath } = useOrgNavigation();

const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);
// Extract folder ID whether folder is a string or object
const orgFolder = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === 'string' ? folder : folder.id;
});
const subfolders = ref<any[]>([]);
const documentCategories = ref<HoaDocumentCategory[]>([]);

// Get folder ID from query params
const parentFolderId = computed(() => route.query.folderId as string || "");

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
      form.document_category = documentCategories.value[0].id;
    }
  } catch (error) {
    console.error("Failed to load categories:", error);
  }
};

// Load categories when org is available
watch(orgId, async () => {
  await loadCategories();
}, { immediate: true });

/**
 * Flatten nested folder tree into a flat array with indentation info
 */
const flattenFolders = (folders: any[], level = 0): any[] => {
  const result: any[] = [];

  for (const folder of folders) {
    result.push({
      id: folder.id,
      name: folder.name,
      level: level
    });

    if (folder.children && folder.children.length > 0) {
      result.push(...flattenFolders(folder.children, level + 1));
    }
  }

  return result;
};

// Load all nested subfolders when organization folder is available
// Also set default folder to org folder if no folder is selected
watch(orgFolder, async (newFolder) => {
  if (newFolder) {
    // Default to org folder if no folder is currently selected
    if (!form.folder) {
      form.folder = newFolder;
    }
    try {
      const folderTree = await folderComposable.getTree(newFolder);
      subfolders.value = flattenFolders(folderTree);
    } catch (error) {
      console.error("Failed to fetch subfolders:", error);
      subfolders.value = [];
    }
  }
}, { immediate: true });

// Set the folder from query params (overrides org folder default)
watch(parentFolderId, (newFolderId) => {
  if (newFolderId) {
    form.folder = newFolderId;
  }
}, { immediate: true });

const loading = ref(false);

// Drag and drop setup
const dropZoneRef = ref<HTMLElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const { isOverDropZone } = useDropZone(dropZoneRef, {
  onDrop: (files) => {
    if (files && files.length > 0) {
      form.file = files[0];
      if (!form.title) {
        form.title = files[0].name.replace(/\.[^/.]+$/, "");
      }
      toast.success(`File "${files[0].name}" ready to upload`);
    }
  },
});

const handleFileChange = (event: Event) => {
  const target = event.target as HTMLInputElement;
  if (target.files && target.files[0]) {
    form.file = target.files[0];
    if (!form.title) {
      form.title = target.files[0].name.replace(/\.[^/.]+$/, "");
    }
    toast.success(`File "${target.files[0].name}" ready to upload`);
  }
};

const triggerFileInput = () => {
  fileInputRef.value?.click();
};

const handleSubmit = async () => {
  if (!form.file || !form.title) {
    toast.error("Please fill all required fields");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  loading.value = true;

  try {
    const selectedFolder = form.folder || orgFolder.value;
    const fileResult = (await uploadFile(form.file, {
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

    if (form.status === "published" && created?.id) {
      await $fetch("/api/org/documents/publish", {
        method: "POST",
        body: { orgId: orgId.value, documentId: created.id },
      });
    }

    toast.success("Document uploaded successfully");
    navigateToOrg("/documents");
  } catch (error) {
    console.error(error);
    toast.error("Failed to upload document");
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
        <AppPageHeader
          :back-to="buildOrgPath('/admin/documents')"
          back-label="Documents"
          title="Upload Document"
          description="Publish a file to your community. Everyone with access to its category will be able to download it."
        />

        <!-- Upload Form -->
        <AppCard>
          <CardContent class="pt-6 space-y-4">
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

            <!-- Dropbox-style drag-and-drop zone -->
            <div>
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
                    Accepted: PDF, Word, Excel
                  </p>
                </div>

                <input
                  ref="fileInputRef"
                  type="file"
                  @change="handleFileChange"
                  class="hidden"
                  accept=".pdf,.doc,.docx,.xls,.xlsx"
                />
              </div>
            </div>

            <AppButton @click="handleSubmit" :disabled="loading" class="w-full">
              {{ loading ? "Uploading..." : "Upload Document" }}
            </AppButton>
          </CardContent>
        </AppCard>
      </PageContainer>
  </div>
</template>
