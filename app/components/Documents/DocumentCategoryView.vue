<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { HoaDocument, HoaDocumentCategory } from "#core/types/directus";

const { list: listDocuments, update: updateDocument, remove: removeDocument } =
  useDirectusItems("hoa_documents");
const { list: listCategories } = useDirectusItems("hoa_document_categories");
const { getAuthUrl } = useDirectusFiles();

// Get org context
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);
const orgFolder = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === "string" ? folder : folder.id;
});

// UI state
const showBatchUploadDialog = ref(false);
const showBatchEditDialog = ref(false);
const showDeleteConfirmDialog = ref(false);
const deleting = useSaving();
/** A moved document sits in its new folder while the move saves. */
const moving = useSaving({ rows: true });

// Selection state
const selectedDocumentIds = ref<Set<string>>(new Set());
const selectedDocuments = ref<Map<string, HoaDocument>>(new Map());

// Drag state
const draggedDocument = ref<HoaDocument | null>(null);

// Status filter
const statusFilter = ref<"published" | "draft" | "archived">("published");

// Fetch categories
const { data: categories, refresh: refreshCategories } = await useAsyncData(
  `doc-categories-view-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];
    const result = await listCategories({
      fields: ["id", "name", "slug", "description", "icon", "sort_by_date", "sort", "status"],
      filter: {
        organization: { _eq: orgId.value },
        status: { _eq: "published" },
      },
      sort: ["sort", "name"],
    });
    return (result || []) as HoaDocumentCategory[];
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Fetch all documents
const { data: documents, refresh: refreshDocuments } = await useAsyncData(
  `all-documents-view-${orgId.value}-${statusFilter.value}`,
  async () => {
    if (!orgId.value) return [];
    const result = await listDocuments({
      fields: [
        "id",
        "title",
        "document_category.id",
        "document_category.name",
        "document_category.slug",
        "status",
        "date_published",
        "date_created",
        "date_updated",
        "folder",
        "file.*",
      ],
      filter: {
        organization: { _eq: orgId.value },
        status: { _eq: statusFilter.value },
      },
      sort: ["sort", "-date_published", "-date_updated", "-date_created"],
    });
    return (result || []) as HoaDocument[];
  },
  {
    watch: [orgId, statusFilter],
    server: false,
  }
);

// Computed: documents grouped by category
const documentsByCategory = computed(() => {
  const grouped: Record<string, HoaDocument[]> = {
    uncategorized: [],
  };

  // Initialize with all categories
  categories.value?.forEach((cat) => {
    grouped[cat.id] = [];
  });

  // Group documents
  documents.value?.forEach((doc) => {
    const catId = moving.choice(
      doc.id,
      typeof doc.document_category === "string"
        ? doc.document_category
        : doc.document_category?.id
    );

    if (catId && grouped[catId]) {
      grouped[catId].push(doc);
    } else {
      grouped.uncategorized.push(doc);
    }
  });

  return grouped;
});

// Computed: total documents
const totalDocuments = computed(() => documents.value?.length || 0);

// Selection helpers
const isSelected = (id: string) => selectedDocumentIds.value.has(id);

const toggleDocumentSelection = (doc: HoaDocument) => {
  const newIds = new Set(selectedDocumentIds.value);
  const newDocs = new Map(selectedDocuments.value);

  if (newIds.has(doc.id)) {
    newIds.delete(doc.id);
    newDocs.delete(doc.id);
  } else {
    newIds.add(doc.id);
    newDocs.set(doc.id, doc);
  }

  selectedDocumentIds.value = newIds;
  selectedDocuments.value = newDocs;
};

const selectAllInCategory = (categoryId: string) => {
  const docs = documentsByCategory.value[categoryId] || [];
  const newIds = new Set(selectedDocumentIds.value);
  const newDocs = new Map(selectedDocuments.value);

  docs.forEach((doc) => {
    newIds.add(doc.id);
    newDocs.set(doc.id, doc);
  });

  selectedDocumentIds.value = newIds;
  selectedDocuments.value = newDocs;
};

// Drafts publish from here: one, the selection, or every draft listed.
const { publish, publishing } = usePublishDocuments();
const allDrafts = computed(() => (statusFilter.value === "draft" ? ((documents.value ?? []) as HoaDocument[]) : []));
const selectedDrafts = computed(() => selectedDocumentsArray.value.filter((d: any) => d?.status === "draft"));
const publishDocs = async (docs: HoaDocument[]) => {
  if (!(await publish(orgId.value, docs as any))) return;
  clearSelection();
  await refreshDocuments();
};

const clearSelection = () => {
  selectedDocumentIds.value = new Set();
  selectedDocuments.value = new Map();
};

const selectedDocumentsArray = computed(() => {
  return Array.from(selectedDocuments.value.values());
});

// Drag and drop handlers
const onDragStart = (doc: HoaDocument, event: DragEvent) => {
  draggedDocument.value = doc;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", doc.id);
  }
};

const onDragEnd = () => {
  draggedDocument.value = null;
};

// The one move path: a drop and the "Move to…" menu both call this, so both
// write the same field through the same update.
const moveDocumentTo = async (doc: HoaDocument, targetCategoryId: string) => {
  const currentCategoryId =
    typeof doc.document_category === "string"
      ? doc.document_category
      : doc.document_category?.id || null;

  // If same category, no update needed
  if (
    (targetCategoryId === "uncategorized" && !currentCategoryId) ||
    targetCategoryId === currentCategoryId
  ) {
    onDragEnd();
    return;
  }

  await moving.run(doc.id, async () => {
    try {
      await updateDocument(doc.id, {
        document_category: targetCategoryId === "uncategorized" ? null : targetCategoryId,
      });
      toast.success("Document moved to category");
      await refreshDocuments();
    } catch (error) {
      console.error("Failed to move document:", error);
      toast.error("Failed to move document");
    } finally {
      onDragEnd();
    }
  }, { choice: targetCategoryId });
};

// A folder column is an AppDropTarget: it shows the landing ring and hands over the
// dragged document's id. The document comes from the drag the card started.
const onFolderDrop = async (targetCategoryId: string, documentId: string) => {
  const doc = draggedDocument.value;
  if (!doc || doc.id !== documentId) return;
  await moveDocumentTo(doc, targetCategoryId);
};

// Keyboard and menu path: the same move, chosen from a select on the card.
// Folders the document is not in, plus Uncategorized when it has a folder.
const moveOptions = (doc: HoaDocument) => {
  const currentId =
    typeof doc.document_category === "string"
      ? doc.document_category
      : doc.document_category?.id || null;
  const folders = (categories.value ?? [])
    .filter((c) => c.id !== currentId)
    .map((c) => ({ value: c.id, label: c.name }));
  return currentId ? [{ value: "uncategorized", label: "Uncategorized" }, ...folders] : folders;
};

const onMoveSelect = async (doc: HoaDocument, event: Event) => {
  const select = event.target as HTMLSelectElement;
  const value = select.value;
  select.value = "";
  if (value) await moveDocumentTo(doc, value);
};

// Batch operations
const handleBatchEditSaved = async () => {
  await refreshDocuments();
  clearSelection();
  showBatchEditDialog.value = false;
};

const confirmBatchDelete = () => {
  if (selectedDocuments.value.size > 0) {
    showDeleteConfirmDialog.value = true;
  }
};

const executeBatchDelete = async () => {
  await deleting.run(async () => {
    const ids = Array.from(selectedDocumentIds.value);
    let successCount = 0;
    let errorCount = 0;

    for (const id of ids) {
      try {
        await removeDocument(id);
        successCount++;
      } catch (error) {
        console.error(`Failed to delete document ${id}:`, error);
        errorCount++;
      }
    }

    if (errorCount === 0) {
      toast.success(`Deleted ${successCount} document(s)`);
    } else {
      toast.warning(`Deleted ${successCount}, failed ${errorCount}`);
    }

    await refreshDocuments();
    showDeleteConfirmDialog.value = false;
    clearSelection();
  });
};

// Download document
const downloadDocument = async (doc: HoaDocument) => {
  try {
    const file = doc.file as any;
    if (!file?.id) {
      toast.error("No file attached to this document");
      return;
    }

    const fileUrl = getAuthUrl(file.id);
    const response = await fetch(fileUrl);

    if (!response.ok) {
      throw new Error("Failed to fetch file");
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;

    const filename = file.filename_download || doc.title || "document";
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  } catch (error) {
    console.error("Failed to download document:", error);
    toast.error("Failed to download document");
  }
};

// Handle batch upload completion
const handleBatchUploadComplete = async () => {
  showBatchUploadDialog.value = false;
  await refreshDocuments();
  toast.success("Documents uploaded successfully");
};

// Format date for display
const formatDate = (dateString: string | null | undefined): string => {
  if (!dateString) return "—";
  return new Date(dateString).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

// Get file icon based on type
const getFileIcon = (doc: HoaDocument): string => {
  const file = doc.file as any;
  if (!file?.type) return "heroicons:document";

  if (file.type.includes("pdf")) return "heroicons:document-text";
  if (file.type.includes("word") || file.type.includes("document"))
    return "heroicons:document";
  if (file.type.includes("sheet") || file.type.includes("excel"))
    return "heroicons:table-cells";
  return "heroicons:document";
};

// Get category by ID
const getCategoryById = (id: string): HoaDocumentCategory | undefined => {
  return categories.value?.find((cat) => cat.id === id);
};
</script>

<template>
  <div class="space-y-6">
    <!-- Header Actions -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-4">
        <!-- Status Filter -->
        <div class="flex items-center gap-2">
          <label class="text-sm font-medium t-text-secondary">Status:</label>
          <select
            v-model="statusFilter"
            class="px-3 py-1.5 rounded-lg text-sm"
          >
            <option value="published">Published</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>

        <!-- Document count -->
        <span class="text-sm t-text-muted">
          {{ totalDocuments }} document{{ totalDocuments !== 1 ? "s" : "" }}
        </span>
      </div>

      <div class="flex items-center gap-2">
        <!-- Selection actions (shown when documents are selected) -->
        <template v-if="selectedDocuments.size > 0">
          <span class="text-sm t-text-accent font-medium">
            {{ selectedDocuments.size }} selected
          </span>
          <AppButton variant="outline" size="sm" @click="clearSelection">
            Clear
          </AppButton>
          <AppButton variant="outline" size="sm" @click="showBatchEditDialog = true">
            <Icon name="heroicons:pencil-square" class="h-4 w-4 mr-1" />
            Edit
          </AppButton>
          <AppButton
            v-if="selectedDrafts.length"
            variant="outline"
            size="sm"
            :saving="publishing"
            saving-label="Publishing…"
            data-testid="documents-publish-selected"
            @click="publishDocs(selectedDrafts)"
          >
            <Icon name="lucide:send" class="h-4 w-4 mr-1" />
            Publish
          </AppButton>
          <AppButton variant="destructive" size="sm" @click="confirmBatchDelete">
            <Icon name="heroicons:trash" class="h-4 w-4 mr-1" />
            Delete
          </AppButton>
        </template>

        <AppButton
          v-else-if="allDrafts.length"
          variant="outline"
          :saving="publishing"
          saving-label="Publishing…"
          data-testid="documents-publish-all"
          @click="publishDocs(allDrafts)"
        >
          <Icon name="lucide:send" class="h-4 w-4 mr-2" />
          {{ allDrafts.length === 1 ? "Publish" : `Publish all ${allDrafts.length}` }}
        </AppButton>

        <!-- Upload button -->
        <AppButton @click="showBatchUploadDialog = true">
          <Icon name="heroicons:cloud-arrow-up" class="h-4 w-4 mr-2" />
          Upload Documents
        </AppButton>
      </div>
    </div>

    <!-- Category Columns -->
    <div class="flex gap-4 overflow-x-auto pb-4">
      <!-- Uncategorized Column -->
      <AppDropTarget
        class="flex-shrink-0 w-80 t-bg-subtle rounded-xl border-2 transition-colors"
        @drop="(p: string) => onFolderDrop('uncategorized', p)"
      >
        <!-- Column Header -->
        <div class="p-4 border-b t-border">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg t-bg-subtle flex items-center justify-center">
                <Icon name="heroicons:inbox" class="h-4 w-4 t-text-secondary" />
              </div>
              <div>
                <h3 class="font-semibold t-text">Uncategorized</h3>
                <p class="text-xs t-text-muted">
                  {{ documentsByCategory.uncategorized?.length || 0 }} documents
                </p>
              </div>
            </div>
            <!-- allow-raw-button: a text link in the category header -->
            <button
              v-if="documentsByCategory.uncategorized?.length > 0"
              @click="selectAllInCategory('uncategorized')"
              class="text-xs t-text-accent hover:underline font-medium"
            >
              Select all
            </button>
          </div>
        </div>

        <!-- Document Cards -->
        <div class="p-2 space-y-2 max-h-[calc(100vh-320px)] overflow-y-auto">
          <div
            v-for="doc in documentsByCategory.uncategorized"
            :key="doc.id"
            class="ios-card t-bg-elevated t-text rounded-lg p-3 cursor-move transition-all"
            :class="{
              'ring-2 ring-[var(--theme-accent-primary)] t-bg-accent/10': isSelected(doc.id),
              'opacity-50': draggedDocument?.id === doc.id,
            }"
            draggable="true"
            @dragstart="onDragStart(doc, $event)"
            @dragend="onDragEnd"
            @click="toggleDocumentSelection(doc)"
          >
            <label class="mb-2 block" @click.stop>
              <span class="sr-only">Move {{ doc.title }} to</span>
              <select
                class="w-full rounded border t-border t-bg-subtle px-2 py-1 text-sm"
                :disabled="moveOptions(doc).length === 0"
                @change="onMoveSelect(doc, $event)"
              >
                <option value="">Move to…</option>
                <option v-for="o in moveOptions(doc)" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
            </label>
            <div class="flex items-start gap-3">
              <!-- Selection checkbox -->
              <div class="flex-shrink-0 pt-0.5">
                <div
                  class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
                  :class="{
                    't-bg-accent t-border-accent': isSelected(doc.id),
                    't-border': !isSelected(doc.id),
                  }"
                >
                  <Icon
                    v-if="isSelected(doc.id)"
                    name="heroicons:check"
                    class="h-3 w-3 t-text-inverse"
                  />
                </div>
              </div>

              <!-- Document info -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                  <Icon :name="getFileIcon(doc)" class="h-4 w-4 t-text-muted flex-shrink-0" />
                  <h4 class="font-medium t-text truncate">{{ doc.title }}</h4>
                </div>
                <p class="text-xs t-text-muted mt-1">
                  {{ formatDate(doc.date_published || doc.date_created) }}
                </p>
              </div>

              <!-- Actions -->
              <ActionButton v-if="doc.status === 'draft'" size="xs" title="Publish" data-testid="documents-publish-one" @click.stop="publishDocs([doc])">
                <template #icon><Icon name="lucide:send" class="h-4 w-4" /></template>
              </ActionButton>
              <ActionButton size="xs" title="Download" @click.stop="downloadDocument(doc)">
                <template #icon><Icon name="heroicons:arrow-down-tray" class="h-4 w-4" /></template>
              </ActionButton>
            </div>
          </div>

          <!-- Empty state -->
          <div
            v-if="!documentsByCategory.uncategorized?.length"
            class="text-center py-8 t-text-muted"
          >
            <Icon name="heroicons:inbox" class="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p class="text-sm">No uncategorized documents</p>
          </div>
        </div>
      </AppDropTarget>

      <!-- Category Columns -->
      <AppDropTarget
        v-for="category in categories"
        :key="category.id"
        class="flex-shrink-0 w-80 t-bg-subtle rounded-xl border-2 transition-colors"
        @drop="(p: string) => onFolderDrop(category.id, p)"
      >
        <!-- Column Header -->
        <div class="p-4 border-b t-border">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                <Icon
                  :name="category.icon || 'heroicons:folder'"
                  class="h-4 w-4 text-primary"
                />
              </div>
              <div>
                <h3 class="font-semibold t-text">{{ category.name }}</h3>
                <p class="text-xs t-text-muted">
                  {{ documentsByCategory[category.id]?.length || 0 }} documents
                </p>
              </div>
            </div>
            <!-- allow-raw-button: a text link in the category header -->
            <button
              v-if="documentsByCategory[category.id]?.length > 0"
              @click="selectAllInCategory(category.id)"
              class="text-xs t-text-accent hover:underline font-medium"
            >
              Select all
            </button>
          </div>
        </div>

        <!-- Document Cards -->
        <div class="p-2 space-y-2 max-h-[calc(100vh-320px)] overflow-y-auto">
          <div
            v-for="doc in documentsByCategory[category.id]"
            :key="doc.id"
            class="ios-card t-bg-elevated t-text rounded-lg p-3 cursor-move transition-all"
            :class="{
              'ring-2 ring-[var(--theme-accent-primary)] t-bg-accent/10': isSelected(doc.id),
              'opacity-50': draggedDocument?.id === doc.id,
            }"
            draggable="true"
            @dragstart="onDragStart(doc, $event)"
            @dragend="onDragEnd"
            @click="toggleDocumentSelection(doc)"
          >
            <label class="mb-2 block" @click.stop>
              <span class="sr-only">Move {{ doc.title }} to</span>
              <select
                class="w-full rounded border t-border t-bg-subtle px-2 py-1 text-sm"
                :disabled="moveOptions(doc).length === 0"
                @change="onMoveSelect(doc, $event)"
              >
                <option value="">Move to…</option>
                <option v-for="o in moveOptions(doc)" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
            </label>
            <div class="flex items-start gap-3">
              <!-- Selection checkbox -->
              <div class="flex-shrink-0 pt-0.5">
                <div
                  class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors"
                  :class="{
                    't-bg-accent t-border-accent': isSelected(doc.id),
                    't-border': !isSelected(doc.id),
                  }"
                >
                  <Icon
                    v-if="isSelected(doc.id)"
                    name="heroicons:check"
                    class="h-3 w-3 t-text-inverse"
                  />
                </div>
              </div>

              <!-- Document info -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                  <Icon :name="getFileIcon(doc)" class="h-4 w-4 t-text-muted flex-shrink-0" />
                  <h4 class="font-medium t-text truncate">{{ doc.title }}</h4>
                </div>
                <p class="text-xs t-text-muted mt-1">
                  {{ formatDate(doc.date_published || doc.date_created) }}
                </p>
              </div>

              <!-- Actions -->
              <ActionButton v-if="doc.status === 'draft'" size="xs" title="Publish" data-testid="documents-publish-one" @click.stop="publishDocs([doc])">
                <template #icon><Icon name="lucide:send" class="h-4 w-4" /></template>
              </ActionButton>
              <ActionButton size="xs" title="Download" @click.stop="downloadDocument(doc)">
                <template #icon><Icon name="heroicons:arrow-down-tray" class="h-4 w-4" /></template>
              </ActionButton>
            </div>
          </div>

          <!-- Empty state -->
          <div
            v-if="!documentsByCategory[category.id]?.length"
            class="text-center py-8 t-text-muted"
          >
            <Icon :name="category.icon || 'heroicons:folder'" class="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p class="text-sm">No documents in this category</p>
            <p class="text-xs mt-1">Drag documents here to categorize</p>
          </div>
        </div>
      </AppDropTarget>

      <!-- Empty state if no categories -->
      <div
        v-if="!categories?.length"
        class="flex-shrink-0 w-80 t-bg-subtle rounded-xl border-2 border-dashed t-border p-8 text-center"
      >
        <Icon name="heroicons:folder-plus" class="h-12 w-12 mx-auto mb-4 t-text-muted" />
        <h3 class="font-medium t-text-secondary">No categories yet</h3>
        <p class="text-sm t-text-muted mt-2">
          Create categories to organize your documents
        </p>
      </div>
    </div>

    <!-- Batch Upload Sheet -->
    <AppBottomSheet
      v-model:open="showBatchUploadDialog"
      title="Upload Documents"
      description="Upload documents to your organization. Files will be stored in the default folder."
      size="lg"
    >
      <DocumentsBatchDocumentUpload
        :initial-folder="orgFolder"
        @complete="handleBatchUploadComplete"
        @close="showBatchUploadDialog = false"
      />
    </AppBottomSheet>

    <!-- Batch Edit Dialog -->
    <DocumentsDocumentBatchEdit
      v-model:open="showBatchEditDialog"
      :documents="selectedDocumentsArray"
      @saved="handleBatchEditSaved"
    />

    <!-- Delete Confirmation Dialog -->
    <Dialog :open="showDeleteConfirmDialog" @update:open="(v) => deleting.active.value || (showDeleteConfirmDialog = v)">
      <AppDialogContent class="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Delete Documents</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete {{ selectedDocuments.size }} document{{
              selectedDocuments.size !== 1 ? "s" : ""
            }}? This action cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter :ref="deleting.root">
          <AppButton variant="outline" @click="showDeleteConfirmDialog = false">
            Cancel
          </AppButton>
          <AppButton variant="destructive" :saving="deleting.is()" saving-label="Deleting…" @click="executeBatchDelete">
            Delete {{ selectedDocuments.size }} Document{{
              selectedDocuments.size !== 1 ? "s" : ""
            }}
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>
  </div>
</template>
