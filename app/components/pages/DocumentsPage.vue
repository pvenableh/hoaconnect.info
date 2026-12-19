<script setup lang="ts">
/**
 * Documents (admin/documents).
 *
 * The desk keeps everything: the category view, the folder tree with drag and
 * drop, Select and batch edit, New folder, batch upload, and the categories
 * manager. On a phone (docs/plan-ux-rollout.md W11.4, 2.8 "Storage
 * organisation") the page is for browsing, uploading one file and sharing:
 * categories and folders drill down as grouped rows, a document's row opens
 * its page and its ⋯ has Open, Share (copy the document page's link),
 * Download and Delete (confirmed). Upload is one file in a sheet. Organising
 * (categories, folders, moving, batch edit) is one line, "Organise files on a
 * computer", with Copy link. The phone reads nothing the desk does not.
 */
import { toast } from "vue-sonner";
import { useStorageFormat } from "#core/app/composables/useStorageFormat";
import { phoneFileMeta } from "~/components/storage/PhoneFileRow.vue";

const { confirm } = useConfirm();

interface TreeNode {
  id: string;
  name: string;
  type: "folder" | "file";
  parent: string | null;
  children?: TreeNode[];
  data?: any;
  expanded?: boolean;
}

const { list: listDocuments, remove: removeDocument } =
  useDirectusItems("hoa_documents");
const { getAuthUrl, moveToFolder } = useDirectusFiles();
const folderComposable = useDirectusFolders();
const { buildOrgPath } = useOrgNavigation();

// Await to ensure org is loaded during SSR
const { selectedOrgId, currentOrg } = await useSelectedOrg();

const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);
// Extract folder ID whether folder is a string or object
const orgFolder = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === 'string' ? folder : folder.id;
});

// Folder state
const allFolders = ref<any[]>([]);
const selectedParentFolder = ref<string | null>(null);

// Filter state
const category = ref<
  "all" | "bylaws" | "financials" | "meeting_minutes" | "notices"
>("all");
const status = ref<"published" | "draft" | "archived">("published");

// UI state
const showCreateFolderDialog = ref(false);
const showCategoryManager = ref(false);
const showBatchUploadDialog = ref(false);
const phone = usePhoneLayout();
// Phone: upload ONE file in a sheet (the desk's batch upload is a desk tool).
const showPhoneUpload = ref(false);
const phoneUploadForm = ref<{ loading: boolean } | null>(null);
// "+ New → Upload Document" and Spotlight land here with ?new=document.
useCreateIntent("document", () => {
  if (phone.value) showPhoneUpload.value = true;
  else showBatchUploadDialog.value = true;
});
// Linkable, replace-not-push — the same tab contract as every other page.
const activeTab = useTabQuery({
  // `?tab=` belongs to the Library hub; this page's own two views ride on `?view=`.
  key: "view",
  values: ["categories", "files"],
  fallback: "categories",
});

const tabItems = [
  { value: "categories", label: "Categories", icon: "lucide:layout-grid" },
  { value: "files", label: "File library", icon: "lucide:folder" },
];
const batchUploadTargetFolder = ref<string | null>(null);
const newFolderName = ref("");
const folderSaving = useSaving();
/** Deletes and inline renames, one key per folder or document. */
const rows = useSaving({ rows: true });
const expandedFolders = ref<Set<string>>(new Set());

// Drag and drop state
const draggedItem = ref<any>(null);
const draggedItemType = ref<"file" | "folder" | null>(null);
const dragOverItem = ref<string | null>(null);

// Edit state
const editingId = ref<string | null>(null);

// Selection state for batch editing
const selectionMode = ref(false);
const selectedDocumentIds = ref<Set<string>>(new Set());
const selectedDocuments = ref<Map<string, any>>(new Map());
const showBatchEditDialog = ref(false);

// Load all folders recursively
const loadAllFolders = async () => {
  if (!orgFolder.value) return;

  try {
    const result = await folderComposable.list({
      filter: {},
      fields: ["id", "name", "parent"],
    });

    if (Array.isArray(result)) {
      // Create a new array to ensure reactivity triggers
      allFolders.value = [...result];
    } else {
      allFolders.value = [];
    }
  } catch (error) {
    console.error("Failed to fetch folders:", error);
    allFolders.value = [];
  }
};

// Build tree structure from flat folder list
const buildTree = (
  folders: any[],
  parentId: string | null = null
): TreeNode[] => {
  return folders
    .filter((folder) => folder.parent === parentId)
    .map((folder) => ({
      id: folder.id,
      name: folder.name,
      type: "folder" as const,
      parent: folder.parent,
      data: folder,
      expanded: expandedFolders.value.has(folder.id),
      children: buildTree(folders, folder.id),
    }));
};

/**
 * The folder a document is shown in: its file's folder (the library's source
 * of truth), else the document's own `folder`, else the community's top
 * folder. A document with no file (a draft whose upload never happened) or
 * one filed in a folder this tree doesn't hold used to be drawn nowhere.
 */
const knownFolderIds = computed(() => new Set([orgFolder.value, ...allFolders.value.map((f: any) => f.id)].filter(Boolean)));
const refId = (v: any): string | null => (v && typeof v === "object" ? v.id : v) || null;
const docFolder = (doc: any): string | null => {
  const id = refId(doc.file?.folder) ?? refId(doc.folder);
  return id && knownFolderIds.value.has(id) ? id : orgFolder.value;
};

// Build complete tree with folders and documents
const documentTree = computed(() => {
  if (!orgFolder.value) return [];

  // Build subfolders tree
  const subfolderTree = buildTree(allFolders.value, orgFolder.value);

  // Create the root org folder node
  const rootNode: TreeNode = {
    id: orgFolder.value,
    name: organization.value?.name || "Documents",
    type: "folder" as const,
    parent: null,
    expanded: expandedFolders.value.has(orgFolder.value),
    children: subfolderTree,
  };

  if (documents.value) {
    const addDocumentsToTree = (nodes: TreeNode[]) => {
      nodes.forEach((node) => {
        if (node.type === "folder") {
          const folderDocs = documents.value?.filter((doc: any) => docFolder(doc) === node.id) || [];

          const docNodes: TreeNode[] = folderDocs.map((doc: any) => ({
            id: doc.id,
            name: doc.title,
            type: "file" as const,
            parent: node.id,
            data: doc,
          }));

          node.children = [...(node.children || []), ...docNodes];

          addDocumentsToTree(node.children.filter((n) => n.type === "folder"));
        }
      });
    };

    addDocumentsToTree([rootNode]);
  }

  return [rootNode];
});

// Create a new subfolder
const createFolder = async () => {
  if (!newFolderName.value.trim()) {
    toast.error("Folder name is required");
    return;
  }

  if (!selectedParentFolder.value) {
    toast.error("No parent folder selected");
    return;
  }

  await folderSaving.run(async () => {
    try {
      await folderComposable.create({
        name: newFolderName.value.trim(),
        parent: selectedParentFolder.value,
      });

      toast.success("Folder created successfully");
      await loadAllFolders();
      newFolderName.value = "";
      showCreateFolderDialog.value = false;
      if (selectedParentFolder.value) {
        // Create new Set to ensure reactivity
        expandedFolders.value = new Set([...expandedFolders.value, selectedParentFolder.value]);
      }
    } catch (error) {
      console.error("Failed to create folder:", error);
      toast.error("Failed to create folder");
    }
  });
};

// Delete a folder
const deleteFolder = async (folderId: string) => {
  if (
    !(await confirm({
      title: "Delete this folder?",
      body: "All files inside will be moved to the parent folder.",
      confirmLabel: "Delete",
      destructive: true,
    }))
  )
    return;

  await rows.run(folderId, async () => {
    try {
      await folderComposable.remove(folderId);
      await loadAllFolders();
      await refresh();
      toast.success("Folder deleted");
    } catch (error) {
      console.error("Failed to delete folder:", error);
      toast.error("Failed to delete folder");
    }
  });
};

// Rename a folder. The row shows the new name while it saves; refused, its
// editor comes back with the typed name.
const renameFolder = async (folderId: string, newName: string) => {
  await rows.run(folderId, async () => {
    try {
      await folderComposable.update(folderId, { name: newName });
      if (editingId.value === folderId) editingId.value = null;
      await loadAllFolders();
      toast.success("Folder renamed");
    } catch (error) {
      console.error("Failed to rename folder:", error);
      toast.error("Failed to rename folder");
    }
  }, { choice: newName });
};

// Rename a document
const renameDocument = async (documentId: string, newName: string) => {
  await rows.run(documentId, async () => {
    try {
      const { update: updateDocument } = useDirectusItems("hoa_documents");
      await updateDocument(documentId, { title: newName });
      if (editingId.value === documentId) editingId.value = null;
      await refresh();
      toast.success("Document renamed");
    } catch (error) {
      console.error("Failed to rename document:", error);
      toast.error("Failed to rename document");
    }
  }, { choice: newName });
};

// Edit handlers
const startEdit = (id: string) => {
  editingId.value = id;
};

const cancelEdit = () => {
  editingId.value = null;
};

// Selection handlers for batch editing
const toggleSelectionMode = () => {
  selectionMode.value = !selectionMode.value;
  if (!selectionMode.value) {
    // Clear selection when exiting selection mode
    selectedDocumentIds.value = new Set();
    selectedDocuments.value = new Map();
  }
};

const toggleDocumentSelection = (id: string, doc: any) => {
  const newIds = new Set(selectedDocumentIds.value);
  const newDocs = new Map(selectedDocuments.value);

  if (newIds.has(id)) {
    newIds.delete(id);
    newDocs.delete(id);
  } else {
    newIds.add(id);
    newDocs.set(id, doc);
  }

  selectedDocumentIds.value = newIds;
  selectedDocuments.value = newDocs;
};

const openEditForDocument = (doc: any) => {
  // Open batch edit dialog for a single document
  selectedDocumentIds.value = new Set([doc.id]);
  selectedDocuments.value = new Map([[doc.id, doc]]);
  showBatchEditDialog.value = true;
};

const openBatchEdit = () => {
  if (selectedDocuments.value.size > 0) {
    showBatchEditDialog.value = true;
  }
};

const handleBatchEditSaved = async () => {
  await refresh();
  // Clear selection after successful edit
  selectedDocumentIds.value = new Set();
  selectedDocuments.value = new Map();
  selectionMode.value = false;
};

const selectedDocumentsArray = computed(() => {
  return Array.from(selectedDocuments.value.values());
});

// Fetch documents
const { data: documents, refresh } = await useAsyncData(
  `documents-${orgId.value}-${category.value}-${status.value}`,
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
        "file.folder.*",
      ],
      filter: {
        organization: { _eq: orgId.value },
        status: { _in: [status.value] },
        ...(category.value !== "all" && { document_category: { slug: { _eq: category.value } } }),
      },
      sort: ["sort", "-date_published", "-date_updated", "-date_created"],
    });
    return result || [];
  },
  {
    watch: [category, status, orgId],
    server: false,
  }
);

// Delete document
// Drafts publish from here (until 2026-12-17 only the upload form could).
const { publish, publishing } = usePublishDocuments();
const draftDocuments = computed(() => (status.value === "draft" ? (documents.value ?? []) : []) as any[]);
const handlePublish = async (docs: any[]) => {
  if (await publish(orgId.value, docs)) await refresh();
};

const handleDelete = async (id: string) => {
  if (!(await confirm({ title: "Delete this document?", confirmLabel: "Delete", destructive: true }))) return;

  await rows.run(id, async () => {
    try {
      await removeDocument(id);
      await refresh();
      toast.success("Document deleted");
    } catch {
      toast.error("Failed to delete document");
    }
  });
};

// Download document
const downloadDocument = async (doc: any) => {
  try {
    const fileUrl = getAuthUrl(doc.file.id);
    const response = await fetch(fileUrl);

    if (!response.ok) {
      throw new Error("Failed to fetch file");
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;

    // Use the document title or original filename for download
    const filename = doc.file.filename_download || doc.title || "document";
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

// Drag and drop handlers
const startDrag = (item: any, type: "file" | "folder") => {
  draggedItem.value = item;
  draggedItemType.value = type;
};

const endDrag = () => {
  draggedItem.value = null;
  draggedItemType.value = null;
  dragOverItem.value = null;
};

const onDragOver = (targetId: string, event: DragEvent) => {
  event.preventDefault();
  dragOverItem.value = targetId;
};

const onDragLeave = () => {
  dragOverItem.value = null;
};

const onDrop = async (targetFolderId: string, event: DragEvent) => {
  event.preventDefault();
  dragOverItem.value = null;

  if (!draggedItem.value || !draggedItemType.value) return;

  if (
    draggedItemType.value === "folder" &&
    draggedItem.value.id === targetFolderId
  ) {
    toast.error("Cannot move a folder into itself");
    endDrag();
    return;
  }

  if (draggedItemType.value === "folder") {
    const isDescendant = (
      folderId: string,
      potentialDescendantId: string
    ): boolean => {
      const folder = allFolders.value.find(
        (f) => f.id === potentialDescendantId
      );
      if (!folder) return false;
      if (folder.parent === folderId) return true;
      if (folder.parent) return isDescendant(folderId, folder.parent);
      return false;
    };

    if (isDescendant(draggedItem.value.id, targetFolderId)) {
      toast.error("Cannot move a folder into its own subfolder");
      endDrag();
      return;
    }
  }

  try {
    if (draggedItemType.value === "file") {
      // Update both directus_files.folder and hoa_documents.folder (a
      // document with no file has only its own folder to move).
      const { update: updateDocument } = useDirectusItems("hoa_documents");
      const fileId = draggedItem.value.file?.id;
      await Promise.all([
        fileId ? moveToFolder(fileId, targetFolderId) : null,
        updateDocument(draggedItem.value.id, { folder: targetFolderId }),
      ]);
      toast.success("File moved successfully");
      await Promise.all([refresh(), loadAllFolders()]);
    } else if (draggedItemType.value === "folder") {
      await folderComposable.update(draggedItem.value.id, {
        parent: targetFolderId,
      });
      toast.success("Folder moved successfully");
      await loadAllFolders();
      expandedFolders.value = new Set(expandedFolders.value);
    }
  } catch (error) {
    console.error("Failed to move item:", error);
    toast.error("Failed to move item");
  } finally {
    endDrag();
  }
};

// Toggle folder expansion
const toggleFolder = (folderId: string) => {
  const newSet = new Set(expandedFolders.value);
  if (newSet.has(folderId)) {
    newSet.delete(folderId);
  } else {
    newSet.add(folderId);
  }
  expandedFolders.value = newSet;
};

// Open create folder dialog with selected parent
const openCreateFolderDialog = (parentFolderId: string) => {
  selectedParentFolder.value = parentFolderId;
  showCreateFolderDialog.value = true;
};

// Open batch upload dialog for a specific folder
const openBatchUploadForFolder = (folderId: string) => {
  batchUploadTargetFolder.value = folderId;
  showBatchUploadDialog.value = true;
};

// Initialize folders when organization is loaded
watch(
  orgFolder,
  async (newFolder) => {
    if (newFolder) {
      selectedParentFolder.value = newFolder;
      await loadAllFolders();
      // Expand the org folder and its immediate children by default
      const newSet = new Set(expandedFolders.value);
      newSet.add(newFolder);
      const rootFolders = allFolders.value.filter(
        (f) => f.parent === newFolder
      );
      rootFolders.forEach((f) => newSet.add(f.id));
      expandedFolders.value = newSet;
    }
  },
  { immediate: true }
);

// ---- the phone: drill-down rows, share, upload one ----
const { formatFileSize, fileKind, iconForKind } = useStorageFormat();

/** The open folder on a phone; null is the org's root folder. */
const phoneFolderId = ref<string | null>(null);
const phoneFolder = computed(() => phoneFolderId.value ?? orgFolder.value);
/** The open category on a phone (`uncategorized` for none); null is the list of categories. */
const phoneCategoryId = ref<string | null>(null);

const phoneSubfolders = computed(() =>
  allFolders.value
    .filter((f) => f.parent === phoneFolder.value)
    .sort((a, b) => String(a.name).localeCompare(String(b.name))),
);
const phoneFolderDocs = computed(() =>
  (documents.value || []).filter((d: any) => docFolder(d) === phoneFolder.value),
);
/** Root first, then each folder down to the open one: the phone's way back up. */
const phoneTrail = computed(() => {
  const trail: { id: string | null; name: string }[] = [];
  let id = phoneFolderId.value;
  for (let guard = 0; id && id !== orgFolder.value && guard < 50; guard++) {
    const f = allFolders.value.find((x) => x.id === id);
    if (!f) break;
    trail.unshift({ id: f.id, name: f.name });
    id = f.parent;
  }
  return [{ id: null, name: organization.value?.name || "Documents" }, ...trail];
});
const folderDocCount = (folderId: string) =>
  (documents.value || []).filter((d: any) => docFolder(d) === folderId).length;

const categoryKey = (doc: any) => doc.document_category?.id || "uncategorized";
const phoneCategories = computed(() => {
  const groups = new Map<string, { id: string; name: string; count: number }>();
  for (const doc of documents.value || []) {
    const id = categoryKey(doc);
    const g = groups.get(id) ?? { id, name: doc.document_category?.name || "Uncategorized", count: 0 };
    g.count++;
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) =>
    a.id === "uncategorized" ? 1 : b.id === "uncategorized" ? -1 : a.name.localeCompare(b.name),
  );
});
const phoneCategory = computed(() => phoneCategories.value.find((c) => c.id === phoneCategoryId.value) ?? null);
const phoneCategoryDocs = computed(() =>
  (documents.value || []).filter((d: any) => categoryKey(d) === phoneCategoryId.value),
);

const countLabel = (n: number) => `${n} document${n === 1 ? "" : "s"}`;
const docTo = (doc: any) => buildOrgPath(`/documents/${doc.id}`);
const docIcon = (doc: any) => iconForKind(fileKind(doc.file?.type, doc.file?.filename_download));
const docMeta = (doc: any) =>
  phoneFileMeta(
    fileKind(doc.file?.type, doc.file?.filename_download),
    formatFileSize(doc.file?.filesize),
    doc.date_published || doc.date_updated || doc.date_created,
  );

// Share = the document's own page, which members open by signing in. No new
// public link: the file itself stays behind the community's sign-in.
async function shareDocument(doc: any) {
  const url = `${window.location.origin}${docTo(doc)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Link copied", { description: "Members open it after signing in." });
  } catch {
    toast("Share this link", { description: url });
  }
}

// Phone filter: status only (the categories tab is the category filter).
const STATUS_ITEMS = [
  { value: "published", label: "Published" },
  { value: "draft", label: "Drafts" },
  { value: "archived", label: "Archived" },
];
const phoneFilterOpen = ref(false);
const statusModel = computed({
  get: () => status.value as string,
  set: (v: string) => (status.value = v as typeof status.value),
});
const phoneChips = computed(() =>
  status.value === "published"
    ? []
    : [{ key: "status", label: STATUS_ITEMS.find((i) => i.value === status.value)!.label }],
);

const handlePhoneUploadDone = async () => {
  showPhoneUpload.value = false;
  await refresh();
};

// Handle batch upload completion
const handleBatchUploadComplete = async () => {
  showBatchUploadDialog.value = false;
  await Promise.all([refresh(), loadAllFolders()]);
  toast.success("Documents added successfully");
};
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-8">
      <AppPageHeader
        title="Documents"
        description="Community documents, bylaws, and records."
      >
        <template #actions>
          <AppButton v-if="phone" data-testid="documents-phone-upload" @click="showPhoneUpload = true">
            <Icon name="lucide:upload" />
            Upload
          </AppButton>
          <AppButton
            v-else
            variant="outline"
            :aria-pressed="showCategoryManager"
            :class="{ 'app-btn-on': showCategoryManager }"
            @click="showCategoryManager = !showCategoryManager"
          >
            <Icon name="lucide:tag" />
            Manage categories
          </AppButton>
        </template>
      </AppPageHeader>
      <slot name="tabs" />

      <!-- Category Manager (collapsible) -->
      <DocumentsCategoryManager v-if="showCategoryManager && !phone" />

      <AppTabLine v-model="activeTab" :items="tabItems" label="Document views" />

      <!-- The phone: browse by category or folder, upload one, share (§2.8). -->
      <div v-if="phone" class="space-y-4" data-testid="documents-phone">
        <AppFilterSheet
          v-model:open="phoneFilterOpen"
          :chips="phoneChips"
          @remove="status = 'published'"
          @clear="status = 'published'"
        >
          <AppSegmentedControl v-model="statusModel" :items="STATUS_ITEMS" label="Status" fill />
        </AppFilterSheet>

        <!-- Categories: the list of categories, then one category's documents. -->
        <template v-if="activeTab === 'categories'">
          <AppGroupedList
            v-if="!phoneCategoryId"
            as="ul"
            :empty="!phoneCategories.length"
            empty-icon="lucide:file-text"
            empty-title="No documents here"
            empty-description="Upload a file, or change the status filter."
          >
            <li v-for="cat in phoneCategories" :key="cat.id">
              <AppGroupedRow
                button
                :title="cat.name"
                :trailing="String(cat.count)"
                data-testid="documents-phone-category"
                @click="phoneCategoryId = cat.id"
              />
            </li>
          </AppGroupedList>
          <template v-else>
            <AppButton variant="ghost" size="sm" data-testid="documents-phone-up" @click="phoneCategoryId = null">
              <Icon name="lucide:chevron-left" />
              Categories
            </AppButton>
            <h2 class="type-card px-1">{{ phoneCategory?.name ?? "Uncategorized" }}</h2>
            <AppGroupedList as="ul" :empty="!phoneCategoryDocs.length" empty-icon="lucide:file-text" empty-title="No documents here">
              <li v-for="doc in phoneCategoryDocs" :key="doc.id">
                <StoragePhoneFileRow :title="doc.title" :meta="docMeta(doc)" :icon="docIcon(doc)" :to="docTo(doc)">
                  <DropdownMenuItem as-child><NuxtLink :to="docTo(doc)"><Icon name="lucide:eye" class="mr-2 h-4 w-4" />Open</NuxtLink></DropdownMenuItem>
                  <DropdownMenuItem data-testid="documents-phone-share" @select="shareDocument(doc)"><Icon name="lucide:link" class="mr-2 h-4 w-4" />Share link</DropdownMenuItem>
                  <DropdownMenuItem v-if="doc.file?.id" @select="downloadDocument(doc)"><Icon name="lucide:download" class="mr-2 h-4 w-4" />Download</DropdownMenuItem>
                  <DropdownMenuItem v-if="doc.status === 'draft'" data-testid="documents-phone-publish" @select="handlePublish([doc])"><Icon name="lucide:send" class="mr-2 h-4 w-4" />Publish</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem class="text-destructive" @select="handleDelete(doc.id)"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                </StoragePhoneFileRow>
              </li>
            </AppGroupedList>
          </template>
        </template>

        <!-- Folders: the open folder's subfolders, then its documents. -->
        <template v-else>
          <nav v-if="phoneTrail.length > 1" class="flex flex-wrap items-center gap-1" aria-label="Folders" data-testid="documents-phone-trail">
            <template v-for="(crumb, i) in phoneTrail" :key="crumb.id ?? 'root'">
              <Icon v-if="i > 0" name="lucide:chevron-right" class="h-3.5 w-3.5 t-text-muted" />
              <AppButton variant="ghost" size="sm" :disabled="i === phoneTrail.length - 1" @click="phoneFolderId = crumb.id">
                {{ crumb.name }}
              </AppButton>
            </template>
          </nav>
          <AppGroupedList
            as="ul"
            :empty="!phoneSubfolders.length && !phoneFolderDocs.length"
            empty-icon="lucide:folder-open"
            empty-title="This folder is empty"
            empty-description="Upload a file, or change the status filter."
          >
            <li v-for="folder in phoneSubfolders" :key="folder.id">
              <AppGroupedRow
                button
                icon="lucide:folder"
                :title="folder.name"
                :trailing="String(folderDocCount(folder.id))"
                data-testid="documents-phone-folder"
                @click="phoneFolderId = folder.id"
              />
            </li>
            <li v-for="doc in phoneFolderDocs" :key="doc.id">
              <StoragePhoneFileRow :title="doc.title" :meta="docMeta(doc)" :icon="docIcon(doc)" :to="docTo(doc)">
                <DropdownMenuItem as-child><NuxtLink :to="docTo(doc)"><Icon name="lucide:eye" class="mr-2 h-4 w-4" />Open</NuxtLink></DropdownMenuItem>
                <DropdownMenuItem data-testid="documents-phone-share" @select="shareDocument(doc)"><Icon name="lucide:link" class="mr-2 h-4 w-4" />Share link</DropdownMenuItem>
                <DropdownMenuItem v-if="doc.file?.id" @select="downloadDocument(doc)"><Icon name="lucide:download" class="mr-2 h-4 w-4" />Download</DropdownMenuItem>
                <DropdownMenuItem v-if="doc.status === 'draft'" data-testid="documents-phone-publish" @select="handlePublish([doc])"><Icon name="lucide:send" class="mr-2 h-4 w-4" />Publish</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem class="text-destructive" @select="handleDelete(doc.id)"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
              </StoragePhoneFileRow>
            </li>
          </AppGroupedList>
        </template>

        <!-- Categories, folders, moving and batch edit are desk tools (§2.8). -->
        <AppDeskOnly label="Organise files on a computer" hint="Open it on a computer to organise files." data-testid="documents-desk-only" />
      </div>

      <AppTabPanels v-else :value="activeTab" :items="tabItems">
        <!-- Document Categories Tab -->
        <div v-if="activeTab === 'categories'">
          <DocumentsDocumentCategoryView />
        </div>

        <!-- File Library Tab -->
        <div v-else-if="activeTab === 'files'">
          <!-- File Library Header -->
          <div class="mb-8">
            <h2 class="t-heading text-xl font-light tracking-wide mb-2 flex items-center gap-3">
              <Icon name="heroicons:folder-open" class="w-5 h-5 t-text-accent" />
              File Library
            </h2>
            <p class="t-text-secondary">Organize and manage your documents in folders</p>
          </div>

          <!-- File Library Header Actions -->
          <div class="flex flex-wrap justify-end gap-3 mb-6">
            <!-- Edit Selected button (shown when documents are selected) -->
            <AppButton
              v-if="selectedDocuments.size > 0"
              @click="openBatchEdit"
              variant="default"
            >
              <Icon name="heroicons:pencil-square" class="h-4 w-4 mr-2" />
              Edit {{ selectedDocuments.size }} Selected
            </AppButton>
            <!-- Selection mode toggle -->
            <AppButton
              @click="toggleSelectionMode"
              variant="outline"
              :class="{ 'app-btn-on': selectionMode }"
            >
              <Icon name="heroicons:check-circle" class="h-4 w-4 mr-2" />
              {{ selectionMode ? 'Cancel Select' : 'Select' }}
            </AppButton>
            <AppButton
              @click="openCreateFolderDialog(orgFolder!)"
              variant="outline"
            >
              <Icon name="heroicons:plus" class="h-4 w-4 mr-2" />
              New Folder
            </AppButton>
            <AppButton
              @click="batchUploadTargetFolder = null; showBatchUploadDialog = true"
            >
              <Icon name="heroicons:cloud-arrow-up" class="h-4 w-4 mr-2" />
              Upload Documents
            </AppButton>
          </div>

          <!-- Filters -->
          <div class="ios-card t-bg-elevated p-6 mb-6">
            <TooltipProvider>
              <div class="flex flex-col md:flex-row justify-between gap-6">
                <!-- Category Filters -->
                <div>
                  <label class="t-label mb-3 block">Category</label>
                  <div class="flex gap-2 flex-wrap">
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="All Categories"
                          @click="category = 'all'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            category === 'all'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:bars-3" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>All Categories</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Bylaws"
                          @click="category = 'bylaws'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            category === 'bylaws'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:scale" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Bylaws</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Financials"
                          @click="category = 'financials'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            category === 'financials'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:currency-dollar" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Financials</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Meeting Minutes"
                          @click="category = 'meeting_minutes'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            category === 'meeting_minutes'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:user-group" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Meeting Minutes</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Notices"
                          @click="category = 'notices'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            category === 'notices'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:bell" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Notices</AppTooltipContent>
                    </Tooltip>
                  </div>
                </div>

                <!-- Status Filters -->
                <div>
                  <label class="t-label mb-3 block">Status</label>
                  <div class="flex gap-2 flex-wrap">
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Published"
                          @click="status = 'published'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            status === 'published'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:check" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Published</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Draft"
                          @click="status = 'draft'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            status === 'draft'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:pencil-square" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Draft</AppTooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <!-- allow-raw-button: an icon filter chip (toggle), not an action -->
                        <button
                          aria-label="Archived"
                          @click="status = 'archived'"
                          :class="[
                            'w-12 h-12 rounded-full border-2 transition-all flex items-center justify-center',
                            status === 'archived'
                              ? 't-bg-accent t-border-accent text-white'
                              : 't-bg-elevated t-border hover:t-border-accent',
                          ]"
                        >
                          <Icon name="heroicons:archive-box" class="h-5 w-5" />
                        </button>
                      </TooltipTrigger>
                      <AppTooltipContent>Archived</AppTooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </div>
            </TooltipProvider>
          </div>

          <!-- Drafts: members can't open these until they're published. -->
          <div
            v-if="draftDocuments.length"
            class="ios-card t-bg-elevated mb-4 p-4 flex flex-wrap items-center justify-between gap-3"
            data-testid="documents-drafts-bar"
          >
            <p class="text-sm t-text-secondary">
              {{ draftDocuments.length === 1 ? "1 draft. Members can't open it" : `${draftDocuments.length} drafts. Members can't open them` }}
              until {{ draftDocuments.length === 1 ? "it's" : "they're" }} published.
            </p>
            <AppButton :saving="publishing" saving-label="Publishing…" data-testid="documents-publish-all" @click="handlePublish(draftDocuments)">
              <Icon name="lucide:send" />
              {{ draftDocuments.length === 1 ? "Publish" : `Publish all ${draftDocuments.length}` }}
            </AppButton>
          </div>

          <!-- Document Tree -->
          <div class="ios-card t-bg-elevated overflow-hidden">
            <div class="p-6 border-b t-border-divider">
              <h3 class="t-heading text-lg font-medium tracking-wide mb-1">Documents & Folders</h3>
              <p class="t-text-secondary text-sm">
                Organize your documents into folders. Drag and drop to move items.
              </p>
            </div>
            <div class="p-4">
              <div class="space-y-1">
                <!-- Recursive Tree Component -->
                <TreeNode
                  v-for="node in documentTree"
                  :key="node.id"
                  :node="node"
                  :level="0"
                  :dragged-item="draggedItem"
                  :dragged-item-type="draggedItemType"
                  :drag-over-item="dragOverItem"
                  :editing-id="editingId"
                  :saving-names="rows"
                  :selected-ids="selectedDocumentIds"
                  :selection-mode="selectionMode"
                  @toggle="toggleFolder"
                  @start-drag="startDrag"
                  @end-drag="endDrag"
                  @drag-over="onDragOver"
                  @drag-leave="onDragLeave"
                  @drop="onDrop"
                  @delete-folder="deleteFolder"
                  @delete-document="handleDelete"
                  @create-subfolder="openCreateFolderDialog"
                  @upload-to-folder="openBatchUploadForFolder"
                  @view-document="downloadDocument"
                  @rename-folder="renameFolder"
                  @rename-document="renameDocument"
                  @start-edit="startEdit"
                  @cancel-edit="cancelEdit"
                  @toggle-select="toggleDocumentSelection"
                  @edit-document="openEditForDocument"
                  @publish-document="(doc: any) => handlePublish([doc])"
                />
              </div>

              <!-- First run = no documents under the default filters; a category
                   or status filter that matches nothing is not first run. -->
              <AppEmptyState
                v-if="!documents?.length && category === 'all' && status === 'published'"
                icon="lucide:folder"
                title="Add your community's documents"
                description="Upload the bylaws, minutes and notices your residents need to find."
                :steps="[
                  'Create folders for bylaws, minutes and notices',
                  'Upload your documents into them',
                  'Publish them so residents can find them',
                ]"
                footnote="Drag and drop to reorganize at any time."
                size="sm"
              >
                <template #actions>
                  <AppButton @click="batchUploadTargetFolder = null; showBatchUploadDialog = true">
                    <Icon name="heroicons:cloud-arrow-up" />
                    Upload Documents
                  </AppButton>
                  <AppButton variant="outline" @click="openCreateFolderDialog(orgFolder!)">
                    <Icon name="heroicons:plus" />
                    New Folder
                  </AppButton>
                </template>
              </AppEmptyState>
            </div>
          </div>
        </div>
      </AppTabPanels>
    </PageContainer>

    <!-- Create Folder Dialog -->
    <AppBottomSheet
      v-model:open="showCreateFolderDialog"
      title="Create New Folder"
      :description="`Create a subfolder in ${organization?.name ?? ''}`"
      size="sm"
    >
      <form id="documents-create-folder" :ref="folderSaving.root" class="grid gap-4 py-4" @submit.prevent="createFolder">
        <div class="grid gap-2">
          <Label for="folder-name">Folder Name</Label>
          <AppInput
            id="folder-name"
            v-model="newFolderName"
            placeholder="Enter folder name"
          />
        </div>
      </form>
      <template #footer>
        <AppButton
          type="button"
          @click="showCreateFolderDialog = false"
          variant="outline"
        >
          Cancel
        </AppButton>
        <AppButton type="submit" form="documents-create-folder" :saving="folderSaving.is()" saving-label="Creating…">
          Create Folder
        </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Batch Upload Dialog -->
    <AppBottomSheet
      v-model:open="showBatchUploadDialog"
      title="Batch Upload Documents"
      description="Upload multiple documents at once. Files will be created as drafts for review."
      size="lg"
    >
      <DocumentsBatchDocumentUpload
        :initial-folder="batchUploadTargetFolder"
        @complete="handleBatchUploadComplete"
        @close="showBatchUploadDialog = false"
      />
    </AppBottomSheet>

    <!-- Phone: upload one file -->
    <AppBottomSheet
      v-model:open="showPhoneUpload"
      title="Upload a document"
      description="It is saved as a draft unless you publish it."
      size="lg"
    >
      <DocumentsUploadOneForm
        v-if="showPhoneUpload"
        ref="phoneUploadForm"
        form-id="documents-upload-one"
        hide-submit
        :initial-folder="activeTab === 'files' ? phoneFolder : null"
        @done="handlePhoneUploadDone"
      />
      <template #footer>
        <AppButton type="button" variant="outline" @click="showPhoneUpload = false">Cancel</AppButton>
        <AppButton type="submit" form="documents-upload-one" :saving="!!phoneUploadForm?.loading" saving-label="Uploading…" data-testid="documents-upload-submit">
          Upload
        </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Batch Edit Dialog -->
    <DocumentsDocumentBatchEdit
      v-model:open="showBatchEditDialog"
      :documents="selectedDocumentsArray"
      @saved="handleBatchEditSaved"
    />
  </div>
</template>
