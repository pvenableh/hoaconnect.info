<script setup lang="ts">
/**
 * StorageManagerPage — the org's Dropbox-style file manager.
 *
 * Admin tool for browsing and organizing the organization's storage: folder
 * navigation with breadcrumbs, grid/list views, drag-and-drop upload, create /
 * rename / move / delete for folders and files, a Quick-Look style preview
 * drawer, and the per-org browse-access ("Sharing") control.
 *
 * All data flows through useOrgStorage → the org-scoped, permission-checked
 * /api/org/storage/* routes (never the raw global file routes).
 *
 * On a phone (docs/plan-ux-rollout.md W11.4, 2.8 "Storage organisation") the
 * manager is for browsing, uploading one file and sharing: folders drill down
 * as grouped rows, a file's row opens its preview and its ⋯ has Open,
 * Download, Copy link, Rename and Delete (confirmed). Upload takes one file.
 * Selection, bulk delete, Move, New folder, Sharing and Optimize stay at the
 * desk, behind one line "Organise files on a computer" with Copy link.
 */
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, needsFit } from "#core/app/utils/photo-upload";
import type { AssetPreset } from "#core/shared/asset-url";
import { useStorageFormat } from "#core/app/composables/useStorageFormat";
import { phoneFileMeta } from "~/components/storage/PhoneFileRow.vue";
import type {
  StorageAccess,
  StorageFile,
  StorageFolder,
  StorageMeter,
  OptimizeResult,
} from "#core/app/composables/useOrgStorage";
import { failureReason } from "#core/shared/failure-reason";


const storage = useOrgStorage();
const phone = usePhoneLayout();
const { confirm } = useConfirm();
/** A phone picks one file: documents and photos. */
const PHONE_ACCEPT = "image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt";
const { formatFileSize, fileKind, isImage, iconForKind, colorForKind, fileLabel } =
  useStorageFormat();

const loading = ref(true);
/** The dialogs, one open at a time; the pressed button's name is the key. */
const saving = useSaving();
/** Uploads may run side by side (a second drop is never lost). */
const uploads = useSaving({ rows: true });
const bulkDeleting = useSaving();
// Grid/list is a segmented control now, so the value is a plain string like
// every other one in the app rather than its own two-member union.
const VIEW_MODES = [
  { value: "grid", label: "Grid", icon: "lucide:layout-grid" },
  { value: "list", label: "List", icon: "lucide:list" },
];
const viewMode = ref("grid");
const search = ref("");

const rootId = ref<string | null>(null);
const access = ref<StorageAccess | null>(null);
const map = ref<Record<string, string>>({});

const currentFolderId = ref<string | null>(null);
const isRoot = ref(true);
const breadcrumb = ref<{ id: string; name: string }[]>([]);
const folders = ref<StorageFolder[]>([]);
const files = ref<StorageFile[]>([]);

const selected = ref<Set<string>>(new Set()); // file ids
const dragOver = ref(false);
const uploadInput = ref<HTMLInputElement | null>(null);

// dialogs
const showNewFolder = ref(false);
const newFolderName = ref("");
const renameTarget = ref<{ type: "folder" | "file"; id: string; name: string } | null>(null);
const renameValue = ref("");
const deleteTarget = ref<{ type: "folder" | "file"; id: string; name: string } | null>(null);
const moveTarget = ref<{ type: "folder" | "file"; id: string; name: string } | null>(null);
const showSharing = ref(false);

// preview drawer
const previewFile = ref<StorageFile | null>(null);

const canManage = computed(() => !!access.value?.canManage);

// ---- data loading ----
async function init() {
  loading.value = true;
  try {
    const res = await storage.ensure();
    rootId.value = res.rootId;
    access.value = res.access;
    map.value = res.map;
    currentFolderId.value = res.rootId;
    await load(res.rootId);
    loadMeter();
  } catch (e: any) {
    toast.error(failureReason(e, "Could not open storage"));
  } finally {
    loading.value = false;
  }
}

async function load(folderId: string | null) {
  const res = await storage.list({
    folderId,
    scope: "library",
    search: search.value.trim() || undefined,
  });
  if (res.mode !== "folder") return;
  currentFolderId.value = res.folderId || rootId.value;
  isRoot.value = !!res.isRoot;
  breadcrumb.value = res.breadcrumb || [];
  folders.value = res.folders || [];
  files.value = res.files || [];
  selected.value = new Set();
}

async function reload() {
  if (currentFolderId.value) await load(currentFolderId.value);
}

/** After a write: a list that won't reload must not read as a write that failed. */
async function reread() {
  await reload().catch(() => toast.error("Couldn't refresh the list"));
}

let searchTimer: any;
watch(search, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(reload, 250);
});

onMounted(init);

// ---- navigation ----
function openFolder(f: StorageFolder) {
  search.value = "";
  load(f.id);
}
function goCrumb(id: string) {
  search.value = "";
  load(id);
}

// ---- selection ----
function toggleSelect(id: string) {
  const next = new Set(selected.value);
  next.has(id) ? next.delete(id) : next.add(id);
  selected.value = next;
}
function clearSelection() {
  selected.value = new Set();
}

// ---- upload ----
function pickFiles() {
  uploadInput.value?.click();
}
async function onFilesChosen(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) await uploadFiles(Array.from(input.files));
  input.value = "";
}
async function onDrop(e: DragEvent) {
  dragOver.value = false;
  if (!canManage.value) return;
  const list = e.dataTransfer?.files;
  if (list?.length) await uploadFiles(Array.from(list));
}
let uploadRun = 0;
async function uploadFiles(fileList: File[]) {
  const folderId = currentFolderId.value;
  if (!folderId) return;
  await uploads.run(++uploadRun, async () => {
    let done = 0;
    const total = fileList.length;
    const id = toast.loading(`Uploading 0/${total}…`);
    try {
      for (const f of fileList) {
        // A large photo is redrawn smaller before it is sent (useOrgStorage).
        if (needsFit(f)) toast.loading(PREPARING_PHOTO, { id });
        await storage.upload(f, { folderId, title: f.name });
        done++;
        toast.loading(`Uploading ${done}/${total}…`, { id });
      }
      toast.success(`Uploaded ${done} file${done === 1 ? "" : "s"}`, { id });
    } catch (e: any) {
      toast.error(failureReason(e, "Upload failed"), { id });
    }
    if (!done) return;
    await reread();
    loadMeter();
  });
}

// ---- folder/file mutations ----
async function createFolder() {
  const name = newFolderName.value.trim();
  if (!name) return;
  await saving.run("folder", async () => {
    try {
      await storage.createFolder(name, currentFolderId.value);
      await reread();
      showNewFolder.value = false;
      newFolderName.value = "";
      toast.success("Folder created");
    } catch (e: any) {
      toast.error(failureReason(e, "Could not create folder"));
    }
  });
}

function startRename(type: "folder" | "file", id: string, name: string) {
  renameTarget.value = { type, id, name };
  renameValue.value = name;
}
async function confirmRename() {
  const target = renameTarget.value;
  if (!target) return;
  const name = renameValue.value.trim();
  if (!name) return;
  await saving.run("rename", async () => {
    try {
      if (target.type === "folder") await storage.renameFolder(target.id, name);
      else await storage.renameFile(target.id, name);
      await reread();
      renameTarget.value = null;
      toast.success("Renamed");
    } catch (e: any) {
      toast.error(failureReason(e, "Rename failed"));
    }
  });
}

function startDelete(type: "folder" | "file", id: string, name: string) {
  deleteTarget.value = { type, id, name };
}
// File delete. Folder deletes go through confirmDeleteFolder (keep vs contents).
async function confirmDelete() {
  const target = deleteTarget.value;
  if (target?.type !== "file") return;
  await saving.run("file", async () => {
    try {
      await storage.deleteFile(target.id);
      if (previewFile.value?.id === target.id) previewFile.value = null;
      await reread();
      deleteTarget.value = null;
      loadMeter();
      toast.success("Deleted");
    } catch (e: any) {
      toast.error(failureReason(e, "Delete failed"));
    }
  });
}

// Folder delete — "keep" reparents contents up a level; "contents" deletes all.
async function confirmDeleteFolder(mode: "keep" | "contents") {
  const target = deleteTarget.value;
  if (target?.type !== "folder") return;
  await saving.run(mode, async () => {
    try {
      await storage.deleteFolder(target.id, mode);
      await reread();
      deleteTarget.value = null;
      loadMeter();
      toast.success(mode === "contents" ? "Folder & contents deleted" : "Folder deleted");
    } catch (e: any) {
      toast.error(failureReason(e, "Delete failed"));
    }
  });
}

async function bulkDelete() {
  const ids = [...selected.value];
  const gone: string[] = [];
  if (!ids.length) return;
  await bulkDeleting.run(async () => {
    try {
      for (const id of ids) {
        await storage.deleteFile(id);
        gone.push(id);
      }
      await reread();
      clearSelection();
      loadMeter();
      toast.success(`Deleted ${ids.length} file${ids.length === 1 ? "" : "s"}`);
    } catch (e: any) {
      toast.error(failureReason(e, "Delete failed"));
      // The ones already deleted leave the list; the rest stay picked.
      await reread();
      selected.value = new Set(ids.filter((id) => !gone.includes(id)));
      loadMeter();
    }
  });
}

// ---- move (mini folder navigator) ----
const moveNav = ref<{ id: string; name: string; folders: StorageFolder[]; crumb: { id: string; name: string }[] } | null>(null);
function startMove(type: "folder" | "file", id: string, name: string) {
  moveTarget.value = { type, id, name };
  loadMoveNav(rootId.value!);
}
async function loadMoveNav(folderId: string) {
  const res = await storage.list({ folderId, scope: "library" });
  if (res.mode !== "folder") return;
  moveNav.value = {
    id: res.folderId || folderId,
    name: res.breadcrumb?.at(-1)?.name || "Files",
    folders: res.folders || [],
    crumb: res.breadcrumb || [],
  };
}
async function confirmMove() {
  const target = moveTarget.value;
  const to = moveNav.value?.id;
  if (!target || !to) return;
  await saving.run("move", async () => {
    try {
      if (target.type === "folder") await storage.moveFolder(target.id, to);
      else await storage.moveFile(target.id, to);
      await reread();
      moveTarget.value = null;
      moveNav.value = null;
      toast.success("Moved");
    } catch (e: any) {
      toast.error(failureReason(e, "Move failed"));
    }
  });
}

// ---- sharing setting ----
const browseAccess = ref<StorageAccess["browseAccess"]>("admins_board");
watch(showSharing, (open) => {
  if (open && access.value) browseAccess.value = access.value.browseAccess;
});
async function saveSharing() {
  await saving.run("sharing", async () => {
    try {
      await storage.setBrowseAccess(browseAccess.value);
      if (access.value) access.value.browseAccess = browseAccess.value;
      showSharing.value = false;
      toast.success("Sharing updated");
    } catch (e: any) {
      toast.error(failureReason(e, "Could not update sharing"));
    }
  });
}

// ---- preview ----
function openFile(f: StorageFile) {
  previewFile.value = f;
}
function downloadUrl(f: StorageFile) {
  return `${storage.getUrl(f.id)}?download`;
}
function thumbUrl(f: StorageFile, preset: AssetPreset = "thumb-md") {
  return storage.getUrl(f.id, preset) || "";
}

const SHARING_OPTIONS: { value: StorageAccess["browseAccess"]; label: string; hint: string }[] = [
  { value: "admins_board", label: "Admins & board", hint: "Admins and active board members can browse the library." },
  { value: "all_members", label: "All members", hint: "Any member can browse every file in the library." },
  { value: "admins_only", label: "Admins only", hint: "Only administrators can browse the library." },
];

function relativeDate(d?: string | null) {
  if (!d) return "";
  const date = new Date(d);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// ---- storage meter ----
const { public: { directusUrl } } = useRuntimeConfig();
const meter = ref<StorageMeter | null>(null);
async function loadMeter(recompute = false) {
  try {
    meter.value = await storage.getMeter(recompute);
  } catch {
    /* meter is best-effort — never block the manager on it */
  }
}
const storagePct = computed(() => {
  const m = meter.value;
  if (!m || m.limitBytes == null || m.limitBytes === 0) return 0;
  return Math.min(100, Math.round((m.usedBytes / m.limitBytes) * 100));
});
const meterBarClass = computed(() =>
  storagePct.value >= 90
    ? "bg-destructive"
    : storagePct.value >= 75
      ? "bg-warning"
      : "bg-primary"
);

// ---- copy link ----
const copiedId = ref<string | null>(null);
async function copyLink(file: StorageFile) {
  const url = `${directusUrl}/assets/${file.id}`;
  try {
    await navigator.clipboard.writeText(url);
    copiedId.value = file.id;
    setTimeout(() => {
      if (copiedId.value === file.id) copiedId.value = null;
    }, 1600);
    toast.success("Link copied");
  } catch {
    toast.error("Could not copy link");
  }
}

// ---- optimize (single file, in place) ----
const OPTIMIZABLE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/tiff",
  "image/avif",
]);
function isOptimizable(file: StorageFile) {
  return !!file.type && OPTIMIZABLE_TYPES.has(file.type.toLowerCase());
}
const optimizeTarget = ref<StorageFile | null>(null);
const optimizing = useSaving();
const optimizeResult = ref<OptimizeResult | null>(null);
function startOptimize(file: StorageFile) {
  optimizeTarget.value = file;
  optimizeResult.value = null;
}
async function runOptimize(format: "auto" | "webp") {
  const target = optimizeTarget.value;
  if (!target) return;
  await optimizing.run(async () => {
    try {
      const res = await storage.optimizeFile(target.id, format);
      optimizeResult.value = res;
      if (res.optimized) {
        toast.success(`Saved ${formatFileSize(Math.max(0, res.before - res.after))}`);
        await reread();
        loadMeter();
      } else {
        toast.info("Already optimized — no smaller version.");
      }
    } catch (e: any) {
      toast.error(failureReason(e, "Optimize failed"));
    }
  });
}

// ---- library optimize sweep ----
const showSweep = ref(false);
const sweeping = useSaving();
const sweepDone = ref(false);
const sweepProcessed = ref(0);
const sweepReclaimed = ref(0);
async function runSweep() {
  await sweeping.run(async () => {
    sweepDone.value = false;
    sweepProcessed.value = 0;
    sweepReclaimed.value = 0;
    try {
      let offset = 0;
      // Loop the one-batch endpoint until it reports done (guarded).
      for (let guard = 0; guard < 2000; guard++) {
        const res = await storage.optimizeSweep(offset, 5);
        sweepProcessed.value += res.processed;
        sweepReclaimed.value += res.reclaimedBytes;
        offset = res.nextOffset;
        if (res.done || res.processed === 0) break;
      }
      sweepDone.value = true;
      await reread();
      loadMeter();
    } catch (e: any) {
      toast.error(failureReason(e, "Sweep failed"));
    }
  });
}

// The list view used to be two `v-for`s stacked in one tbody. One array with a
// `kind` on it says the same thing and lets the table own the row semantics —
// including making rows keyboard-reachable, which a `<tr @click>` never was.
// Deliberately not sortable: in a file manager, folders come before files, and
// a name sort that interleaved them would be worse than no sort at all.
const listRows = computed(() => [
  ...folders.value.map((f) => ({ key: `lf-${f.id}`, kind: "folder" as const, folder: f, file: null })),
  ...files.value.map((f) => ({ key: `lfi-${f.id}`, kind: "file" as const, folder: null, file: f })),
]);

const listColumns = [
  { key: "name", label: "Name" },
  { key: "size", label: "Size", hideOnMobile: true },
  { key: "modified", label: "Modified", hideOnMobile: true },
  { key: "actions", label: "", align: "right" as const, class: "w-10" },
];

function openListRow(row: { kind: "folder" | "file"; folder: StorageFolder | null; file: StorageFile | null }) {
  if (row.kind === "folder" && row.folder) openFolder(row.folder);
  else if (row.file) openFile(row.file);
}

// ---- the phone ----
function fileMeta(f: StorageFile) {
  return phoneFileMeta(
    fileKind(f.type, f.filename_download),
    formatFileSize(f.filesize),
    f.modified_on || f.uploaded_on,
  );
}
// Delete on a phone: the shared confirm, then the same delete as the desk.
async function confirmPhoneDelete(f: StorageFile) {
  const ok = await confirm({
    title: "Delete this file?",
    body: `“${fileLabel(f)}” will be permanently deleted. This cannot be undone.`,
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;
  await saving.run("file", async () => {
    try {
      await storage.deleteFile(f.id);
      if (previewFile.value?.id === f.id) previewFile.value = null;
      await reread();
      loadMeter();
      toast.success("Deleted");
    } catch (e: any) {
      toast.error(failureReason(e, "Delete failed"));
    }
  });
}

// ---- on-demand folder size ----
// value: undefined = not loaded, null = loading, number = bytes
const folderSizes = ref<Record<string, number | null>>({});
async function loadFolderSize(id: string) {
  folderSizes.value = { ...folderSizes.value, [id]: null };
  try {
    const res = await storage.folderSize(id);
    folderSizes.value = { ...folderSizes.value, [id]: res.bytes };
  } catch {
    const next = { ...folderSizes.value };
    delete next[id];
    folderSizes.value = next;
    toast.error("Could not size folder");
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
    <AppPageHeader
      title="Files"
      description="Your organization's shared files and folders."
    >
      <template #actions>
        <AppButton v-if="phone && canManage" data-testid="storage-phone-upload" @click="pickFiles">
          <Icon name="lucide:upload" /> Upload
        </AppButton>
        <template v-if="!phone">
        <div class="relative">
          <Icon name="lucide:search" class="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <AppInput v-model="search" placeholder="Search this folder" class="h-9 w-44 pl-8 sm:w-56" />
        </div>
        <AppSegmentedControl v-model="viewMode" :items="VIEW_MODES" size="sm" label="File view" />
        <AppButton v-if="canManage" variant="outline" size="sm" class="h-9" @click="showSweep = true">
          <Icon name="lucide:sparkles" class="mr-1.5 h-4 w-4" /> Optimize
        </AppButton>
        <AppButton v-if="canManage" variant="outline" size="sm" class="h-9" @click="showSharing = true">
          <Icon name="lucide:users" class="mr-1.5 h-4 w-4" /> Sharing
        </AppButton>
        <AppButton v-if="canManage" variant="outline" size="sm" class="h-9" @click="showNewFolder = true">
          <Icon name="lucide:folder-plus" class="mr-1.5 h-4 w-4" /> New folder
        </AppButton>
        <AppButton v-if="canManage" size="sm" class="h-9" @click="pickFiles">
          <Icon name="lucide:upload" class="mr-1.5 h-4 w-4" /> Upload
        </AppButton>
        </template>
        <!-- One file at a time on a phone; the desk picks many. -->
        <input
          ref="uploadInput"
          type="file"
          :multiple="!phone"
          :accept="phone ? PHONE_ACCEPT : undefined"
          class="hidden"
          data-testid="storage-upload-input"
          @change="onFilesChosen"
        />
      </template>
    </AppPageHeader>
    <slot name="tabs" />

    <!-- Breadcrumb -->
    <nav class="mb-3 flex items-center gap-1 text-sm text-muted-foreground">
      <template v-for="(crumb, i) in breadcrumb" :key="crumb.id">
        <Icon v-if="i > 0" name="lucide:chevron-right" class="h-3.5 w-3.5 opacity-50" />
        <!-- allow-raw-button: a breadcrumb text link -->
        <!-- allow-shape: a breadcrumb text link -->
        <button
          class="rounded px-1.5 py-0.5 transition hover:bg-muted hover:text-foreground"
          :class="i === breadcrumb.length - 1 ? 'font-medium text-foreground' : ''"
          @click="goCrumb(crumb.id)"
        >
          {{ i === 0 ? "Files" : crumb.name }}
        </button>
      </template>
    </nav>

    <!-- Storage meter -->
    <div v-if="meter" class="mb-3 rounded-xl border bg-background/60 px-3.5 py-2.5">
      <div class="flex items-center justify-between text-xs">
        <span class="font-medium text-foreground">Storage</span>
        <span class="text-muted-foreground">
          <template v-if="meter.limitBytes == null">
            {{ formatFileSize(meter.usedBytes) }} used · Unlimited
          </template>
          <template v-else>
            {{ formatFileSize(meter.usedBytes) }} of {{ formatFileSize(meter.limitBytes) }}
            ({{ storagePct }}%)
          </template>
        </span>
      </div>
      <div v-if="meter.limitBytes != null" class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          class="h-full rounded-full transition-all"
          :class="meterBarClass"
          :style="{ width: Math.max(2, storagePct) + '%' }"
        />
      </div>
      <p
        v-if="meter.limitBytes != null && storagePct >= 90"
        class="mt-1.5 text-xs text-destructive"
      >
        You're almost out of storage. Delete or optimize files, or add more storage in Settings → Subscription.
      </p>
    </div>

    <!-- The phone: folders and files as rows (§2.8: browse, upload one, share). -->
    <div v-if="phone" class="space-y-4" data-testid="storage-phone">
      <div class="relative">
        <Icon name="lucide:search" class="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <AppInput v-model="search" placeholder="Search this folder" class="h-11 w-full pl-8" aria-label="Search this folder" />
      </div>
      <div v-if="loading" class="grid place-items-center py-16 text-muted-foreground">
        <Icon name="lucide:loader-2" class="h-8 w-8 animate-spin" />
      </div>
      <AppGroupedList
        v-else
        as="ul"
        :empty="!folders.length && !files.length"
        empty-icon="lucide:folder-open"
        :empty-title="search ? 'No matches' : 'This folder is empty'"
        :empty-description="search ? 'Nothing in this folder matches that.' : canManage ? 'Upload a file to keep it here.' : 'Nothing has been put here yet.'"
      >
        <li v-for="folder in folders" :key="'pf-' + folder.id">
          <AppGroupedRow
            button
            icon="lucide:folder"
            :title="folder.name"
            data-testid="storage-phone-folder"
            @click="openFolder(folder)"
          />
        </li>
        <li v-for="file in files" :key="'pfi-' + file.id">
          <StoragePhoneFileRow
            :title="fileLabel(file)"
            :meta="fileMeta(file)"
            :icon="iconForKind(fileKind(file.type, file.filename_download))"
            @open="openFile(file)"
          >
            <DropdownMenuItem @select="openFile(file)"><Icon name="lucide:eye" class="mr-2 h-4 w-4" />Open</DropdownMenuItem>
            <DropdownMenuItem as-child><a :href="downloadUrl(file)" target="_blank" rel="noopener"><Icon name="lucide:download" class="mr-2 h-4 w-4" />Download</a></DropdownMenuItem>
            <DropdownMenuItem data-testid="storage-phone-share" @select="copyLink(file)"><Icon name="lucide:link" class="mr-2 h-4 w-4" />Copy link</DropdownMenuItem>
            <template v-if="canManage">
              <DropdownMenuItem @select="startRename('file', file.id, fileLabel(file))"><Icon name="lucide:pencil" class="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem class="text-destructive" data-testid="storage-phone-delete" @select="confirmPhoneDelete(file)"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            </template>
          </StoragePhoneFileRow>
        </li>
      </AppGroupedList>

      <!-- Folders, moving, selection, sharing and optimizing are desk tools (§2.8). -->
      <AppDeskOnly v-if="canManage" label="Organise files on a computer" hint="Open it on a computer to organise files." data-testid="storage-desk-only" />
    </div>

    <!-- Main panel -->
    <div
      v-else
      class="ios-card relative min-h-[60vh] p-4 transition"
      :class="dragOver ? 'ring-2 ring-primary/60' : ''"
      @dragover.prevent="canManage && (dragOver = true)"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <!-- drag overlay -->
      <div
        v-if="dragOver"
        class="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5 text-primary"
      >
        <Icon name="lucide:upload-cloud" class="h-10 w-10" />
        <p class="mt-2 text-sm font-medium">Drop files to upload here</p>
      </div>

      <!-- loading -->
      <div v-if="loading" class="grid place-items-center py-24 text-muted-foreground">
        <Icon name="lucide:loader-2" class="h-8 w-8 animate-spin" />
      </div>

      <!-- empty -->
      <AppEmptyState
        v-else-if="!folders.length && !files.length"
        :variant="search ? 'search' : 'empty'"
        icon="lucide:folder-open"
        :title="search ? 'No matches' : 'This folder is empty'"
        :description="
          search
            ? 'Nothing in this folder matches that. Try a different search, or clear it to see everything.'
            : canManage
              ? 'Upload files or create a folder to organize what your community keeps here.'
              : 'Nothing has been put here yet.'
        "
      >
        <AppButton v-if="canManage && !search" size="sm" @click="pickFiles">
          <Icon name="lucide:upload" class="mr-1.5 h-4 w-4" /> Upload files
        </AppButton>
      </AppEmptyState>

      <!-- GRID -->
      <div
        v-else-if="viewMode === 'grid'"
        class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
      >
        <!-- folders -->
        <div
          v-for="folder in folders"
          :key="'f-' + folder.id"
          class="group relative flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-transparent p-3 text-center transition hover:border-border hover:bg-muted/60"
          @dblclick="openFolder(folder)"
          @click="openFolder(folder)"
        >
          <Icon name="lucide:folder" class="h-12 w-12 text-amber-600 dark:text-amber-400" />
          <span class="line-clamp-2 w-full break-words text-xs font-medium">{{ folder.name }}</span>
          <div v-if="canManage" class="absolute right-1 top-1 opacity-0 transition group-hover:opacity-100" @click.stop>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <AppButton type="button" variant="ghost" size="icon-sm" class="size-7 bg-background/80 text-muted-foreground hover:text-foreground" aria-label="More actions">
                  <Icon name="lucide:ellipsis" class="size-4" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem @select="openFolder(folder)"><Icon name="lucide:folder-open" class="mr-2 h-4 w-4" />Open</DropdownMenuItem>
                <DropdownMenuItem @select="startRename('folder', folder.id, folder.name)"><Icon name="lucide:pencil" class="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
                <DropdownMenuItem @select="startMove('folder', folder.id, folder.name)"><Icon name="lucide:folder-input" class="mr-2 h-4 w-4" />Move</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem class="text-destructive" @select="startDelete('folder', folder.id, folder.name)"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <!-- files -->
        <div
          v-for="file in files"
          :key="file.id"
          class="group relative flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-3 text-center transition hover:bg-muted/40"
          :class="selected.has(file.id) ? 'border-primary ring-1 ring-primary' : 'border-transparent hover:border-border'"
          @click="openFile(file)"
        >
          <div class="grid h-20 w-full place-items-center overflow-hidden rounded-lg bg-muted/50">
            <img v-if="isImage(file.type)" :src="thumbUrl(file)" :alt="fileLabel(file)" class="h-full w-full object-cover" loading="lazy" />
            <Icon v-else :name="iconForKind(fileKind(file.type, file.filename_download))" class="h-9 w-9" :class="colorForKind(fileKind(file.type, file.filename_download))" />
          </div>
          <span class="line-clamp-2 w-full break-words text-xs font-medium">{{ fileLabel(file) }}</span>
          <span class="text-[11px] text-muted-foreground">{{ formatFileSize(file.filesize) }}</span>

          <!-- select checkbox -->
          <!-- allow-raw-button: a selection checkbox on a file tile -->
          <!-- allow-shape: a selection checkbox on a file tile -->
          <button
            class="absolute left-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-md border bg-background/90 transition"
            :class="selected.has(file.id) ? 'border-primary bg-primary text-primary-foreground opacity-100' : 'text-transparent opacity-0 group-hover:opacity-100'"
            @click.stop="toggleSelect(file.id)"
          >
            <Icon name="lucide:check" class="h-3 w-3" />
          </button>

          <div class="absolute right-1 top-1 opacity-0 transition group-hover:opacity-100" @click.stop>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <AppButton type="button" variant="ghost" size="icon-sm" class="size-7 bg-background/80 text-muted-foreground hover:text-foreground" aria-label="More actions">
                  <Icon name="lucide:ellipsis" class="size-4" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem @select="openFile(file)"><Icon name="lucide:eye" class="mr-2 h-4 w-4" />Preview</DropdownMenuItem>
                <DropdownMenuItem as-child><a :href="downloadUrl(file)" target="_blank" rel="noopener"><Icon name="lucide:download" class="mr-2 h-4 w-4" />Download</a></DropdownMenuItem>
                <DropdownMenuItem @select="copyLink(file)"><Icon name="lucide:link" class="mr-2 h-4 w-4" />Copy link</DropdownMenuItem>
                <template v-if="canManage">
                  <DropdownMenuItem v-if="isOptimizable(file)" @select="startOptimize(file)"><Icon name="lucide:sparkles" class="mr-2 h-4 w-4" />Optimize</DropdownMenuItem>
                  <DropdownMenuItem @select="startRename('file', file.id, fileLabel(file))"><Icon name="lucide:pencil" class="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
                  <DropdownMenuItem @select="startMove('file', file.id, fileLabel(file))"><Icon name="lucide:folder-input" class="mr-2 h-4 w-4" />Move</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem class="text-destructive" @select="startDelete('file', file.id, fileLabel(file))"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                </template>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <!-- LIST -->
      <div v-else class="overflow-hidden rounded-xl border px-2 pb-2">
        <AppDataTable
          :columns="listColumns"
          :rows="listRows"
          row-key="key"
          :row-class="(row) => (row.file && selected.has(row.file.id) ? 'bg-primary/5' : undefined)"
          empty-title="This folder is empty"
          empty-description="Drop files here, or use New folder to organize what you have."
          empty-icon="lucide:folder-open"
          @row-click="openListRow"
        >
          <template #cell-name="{ row }">
            <div class="flex items-center gap-2">
              <template v-if="row.kind === 'folder'">
                <Icon name="lucide:folder" class="h-5 w-5 text-warning" />
                <span class="font-medium">{{ row.folder!.name }}</span>
              </template>
              <template v-else>
                <img v-if="isImage(row.file!.type)" :src="thumbUrl(row.file!, 'thumb-sm')" class="h-7 w-7 rounded object-cover" loading="lazy" >
                <Icon
                  v-else
                  :name="iconForKind(fileKind(row.file!.type, row.file!.filename_download))"
                  class="h-5 w-5"
                  :class="colorForKind(fileKind(row.file!.type, row.file!.filename_download))"
                />
                <span class="font-medium">{{ fileLabel(row.file!) }}</span>
              </template>
            </div>
          </template>

          <template #cell-size="{ row }">
            <span v-if="row.kind === 'file'" class="text-muted-foreground">{{ formatFileSize(row.file!.filesize) }}</span>
            <template v-else>
              <span v-if="folderSizes[row.folder!.id] === null" class="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Icon name="lucide:loader-2" class="h-3 w-3 animate-spin" /> Sizing…
              </span>
              <span v-else-if="typeof folderSizes[row.folder!.id] === 'number'" class="text-muted-foreground">
                {{ formatFileSize(folderSizes[row.folder!.id]!) }}
              </span>
              <!-- allow-raw-button: a text link inside a file row -->
              <button
                v-else
                class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                @click.stop="loadFolderSize(row.folder!.id)"
              >
                Size
              </button>
            </template>
          </template>

          <template #cell-modified="{ row }">
            <span class="text-muted-foreground">
              {{ row.kind === "file" ? relativeDate(row.file!.modified_on || row.file!.uploaded_on) : "—" }}
            </span>
          </template>

          <template #cell-actions="{ row }">
            <DropdownMenu v-if="row.kind === 'file' || canManage">
              <DropdownMenuTrigger as-child>
                <AppButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="size-7 text-muted-foreground"
                  aria-label="More actions"
                  @click.stop
                >
                  <Icon name="lucide:ellipsis" class="h-4 w-4" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <template v-if="row.kind === 'folder'">
                  <DropdownMenuItem @select="startRename('folder', row.folder!.id, row.folder!.name)"><Icon name="lucide:pencil" class="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
                  <DropdownMenuItem @select="startMove('folder', row.folder!.id, row.folder!.name)"><Icon name="lucide:folder-input" class="mr-2 h-4 w-4" />Move</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem class="text-destructive" @select="startDelete('folder', row.folder!.id, row.folder!.name)"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                </template>
                <template v-else>
                  <DropdownMenuItem @select="openFile(row.file!)"><Icon name="lucide:eye" class="mr-2 h-4 w-4" />Preview</DropdownMenuItem>
                  <DropdownMenuItem as-child><a :href="downloadUrl(row.file!)" target="_blank" rel="noopener"><Icon name="lucide:download" class="mr-2 h-4 w-4" />Download</a></DropdownMenuItem>
                  <DropdownMenuItem @select="copyLink(row.file!)"><Icon name="lucide:link" class="mr-2 h-4 w-4" />Copy link</DropdownMenuItem>
                  <template v-if="canManage">
                    <DropdownMenuItem v-if="isOptimizable(row.file!)" @select="startOptimize(row.file!)"><Icon name="lucide:sparkles" class="mr-2 h-4 w-4" />Optimize</DropdownMenuItem>
                    <DropdownMenuItem @select="startRename('file', row.file!.id, fileLabel(row.file!))"><Icon name="lucide:pencil" class="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
                    <DropdownMenuItem @select="startMove('file', row.file!.id, fileLabel(row.file!))"><Icon name="lucide:folder-input" class="mr-2 h-4 w-4" />Move</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem class="text-destructive" @select="startDelete('file', row.file!.id, fileLabel(row.file!))"><Icon name="lucide:trash-2" class="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                  </template>
                </template>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </template>
        </AppDataTable>
      </div>
    </div>

    <!-- bulk action bar · allow-glass-chrome: it floats over the list -->
    <Transition name="fade">
      <div
        v-if="selected.size && !phone"
        :ref="bulkDeleting.root"
        class="lg lg--thick float-chrome fixed bottom-[calc(var(--app-dock-h,5.5rem)+var(--float-gap)+var(--safe-bottom,0px))] left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-[var(--shape-pill)] py-1.5 pl-5 pr-1.5"
      >
        <span class="text-sm font-medium">{{ selected.size }} selected</span>
        <AppButton v-if="canManage" variant="destructive" size="sm" class="h-8" :saving="bulkDeleting.is()" saving-label="Deleting…" @click="bulkDelete">
          <Icon name="lucide:trash-2" class="mr-1.5 h-4 w-4" /> Delete
        </AppButton>
        <AppButton variant="ghost" size="sm" class="h-8" @click="clearSelection">Clear</AppButton>
      </div>
    </Transition>

    <!-- New folder dialog -->
    <AppBottomSheet
      v-model:open="showNewFolder"
      title="New folder"
      description="Create a folder in the current location."
      size="md"
    >
      <form id="storage-new-folder" :ref="saving.root" @submit.prevent="createFolder">
        <AppInput v-model="newFolderName" placeholder="Folder name" autofocus />
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="showNewFolder = false">Cancel</AppButton>
        <AppButton type="submit" form="storage-new-folder" :saving="saving.is('folder')" saving-label="Creating…" :disabled="!newFolderName.trim()">Create</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Rename dialog -->
    <AppBottomSheet
      :open="!!renameTarget"
      :title="`Rename ${renameTarget?.type ?? ''}`"
      size="md"
      @update:open="(v) => !v && (renameTarget = null)"
    >
      <form id="storage-rename" :ref="saving.root" @submit.prevent="confirmRename">
        <AppInput v-model="renameValue" autofocus />
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="renameTarget = null">Cancel</AppButton>
        <AppButton type="submit" form="storage-rename" :saving="saving.is('rename')" :disabled="!renameValue.trim()">Save</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Delete confirm -->
    <Dialog :open="!!deleteTarget" @update:open="(v) => !v && !saving.active.value && (deleteTarget = null)">
      <AppDialogContent>
        <DialogHeader>
          <DialogTitle>Delete {{ deleteTarget?.type }}?</DialogTitle>
          <DialogDescription>
            <template v-if="deleteTarget?.type === 'folder'">
              What should happen to the contents of “{{ deleteTarget?.name }}”?
            </template>
            <template v-else>
              “{{ deleteTarget?.name }}” will be permanently deleted. This cannot be undone.
            </template>
          </DialogDescription>
        </DialogHeader>

        <!-- Folder: keep-or-delete choice -->
        <div v-if="deleteTarget?.type === 'folder'" class="space-y-2">
          <!-- allow-raw-button: a choice card in a dialog -->
          <!-- allow-shape: a choice card in a dialog -->
          <button
            class="flex w-full items-start gap-3 rounded-xl border p-3 text-left transition hover:bg-muted/40 disabled:opacity-50"
            :disabled="saving.active.value"
            @click="confirmDeleteFolder('keep')"
          >
            <Icon name="lucide:folder-up" class="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <p class="text-sm font-medium">{{ saving.is("keep") ? "Deleting…" : "Keep the files" }}</p>
              <p class="text-xs text-muted-foreground">Move everything inside up one level, then delete the empty folder.</p>
            </div>
          </button>
          <!-- allow-raw-button: a choice card in a dialog -->
          <!-- allow-shape: a choice card in a dialog -->
          <button
            class="flex w-full items-start gap-3 rounded-xl border border-destructive/30 p-3 text-left transition hover:bg-destructive/5 disabled:opacity-50"
            :disabled="saving.active.value"
            @click="confirmDeleteFolder('contents')"
          >
            <Icon name="lucide:trash-2" class="mt-0.5 h-5 w-5 text-destructive" />
            <div>
              <p class="text-sm font-medium text-destructive">{{ saving.is("contents") ? "Deleting…" : "Delete everything" }}</p>
              <p class="text-xs text-muted-foreground">Permanently delete the folder and all files and subfolders inside it. This cannot be undone.</p>
            </div>
          </button>
        </div>

        <DialogFooter>
          <AppButton variant="ghost" :disabled="saving.active.value" @click="deleteTarget = null">Cancel</AppButton>
          <AppButton
            v-if="deleteTarget?.type === 'file'"
            variant="destructive"
            :saving="saving.is('file')"
            saving-label="Deleting…"
            @click="confirmDelete"
          >
            Delete
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>

    <!-- Optimize file dialog -->
    <Dialog :open="!!optimizeTarget" @update:open="(v) => !v && !optimizing.active.value && (optimizeTarget = null, optimizeResult = null)">
      <AppDialogContent>
        <DialogHeader>
          <DialogTitle>Optimize image</DialogTitle>
          <DialogDescription>
            Shrink “{{ optimizeTarget ? fileLabel(optimizeTarget) : '' }}” in place — the file keeps the same link.
          </DialogDescription>
        </DialogHeader>

        <div v-if="!optimizeResult" class="space-y-2">
          <!-- allow-raw-button: a choice card in a dialog -->
          <!-- allow-shape: a choice card in a dialog -->
          <button
            class="flex w-full items-start gap-3 rounded-xl border p-3 text-left transition hover:bg-muted/40 disabled:opacity-50"
            :disabled="optimizing.active.value"
            @click="runOptimize('auto')"
          >
            <Icon name="lucide:mail-check" class="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <p class="text-sm font-medium">Optimize for web &amp; email</p>
              <p class="text-xs text-muted-foreground">Re-encodes to JPEG/PNG — safe everywhere, including Outlook and Gmail. Recommended.</p>
            </div>
          </button>
          <!-- allow-raw-button: a choice card in a dialog -->
          <!-- allow-shape: a choice card in a dialog -->
          <button
            class="flex w-full items-start gap-3 rounded-xl border p-3 text-left transition hover:bg-muted/40 disabled:opacity-50"
            :disabled="optimizing.active.value"
            @click="runOptimize('webp')"
          >
            <Icon name="lucide:image" class="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <p class="text-sm font-medium">Optimize as WebP (smaller)</p>
              <p class="text-xs text-warning">Smaller files, but WebP doesn't display in Outlook or Gmail email.</p>
            </div>
          </button>
          <p v-if="optimizing.active.value" class="flex items-center gap-2 pt-1 text-sm text-muted-foreground">
            <Icon name="lucide:loader-2" class="h-4 w-4 animate-spin" /> Optimizing…
          </p>
        </div>

        <div v-else class="rounded-xl border bg-muted/30 p-4 text-center">
          <template v-if="optimizeResult.optimized">
            <p class="text-sm font-medium text-success">
              Saved {{ formatFileSize(Math.max(0, optimizeResult.before - optimizeResult.after)) }}
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ formatFileSize(optimizeResult.before) }} → {{ formatFileSize(optimizeResult.after) }}
            </p>
          </template>
          <p v-else class="text-sm text-muted-foreground">Already optimized — no smaller version available.</p>
        </div>

        <DialogFooter>
          <AppButton variant="ghost" :disabled="optimizing.active.value" @click="optimizeTarget = null; optimizeResult = null">
            {{ optimizeResult ? "Done" : "Cancel" }}
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>

    <!-- Library optimize sweep dialog -->
    <Dialog :open="showSweep" @update:open="(v) => sweeping.active.value || (showSweep = v)">
      <AppDialogContent>
        <DialogHeader>
          <DialogTitle>Optimize the library</DialogTitle>
          <DialogDescription>
            Re-encode every image in this organization's storage to an email-safe, web-optimized size (JPEG/PNG). Files are shrunk in place, so all existing links keep working.
          </DialogDescription>
        </DialogHeader>

        <div v-if="sweeping.active.value || sweepDone" class="rounded-xl border bg-muted/30 p-4 text-center">
          <p v-if="sweeping.active.value" class="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Icon name="lucide:loader-2" class="h-4 w-4 animate-spin" />
            Optimizing… {{ sweepProcessed }} processed
          </p>
          <template v-else>
            <p class="text-sm font-medium text-success">
              Reclaimed {{ formatFileSize(sweepReclaimed) }}
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ sweepProcessed }} image{{ sweepProcessed === 1 ? "" : "s" }} checked.
            </p>
          </template>
        </div>

        <DialogFooter>
          <AppButton variant="ghost" :disabled="sweeping.active.value" @click="showSweep = false">
            {{ sweepDone ? "Close" : "Cancel" }}
          </AppButton>
          <AppButton v-if="!sweepDone" :saving="sweeping.is()" saving-label="Optimizing…" @click="runSweep">
            <Icon name="lucide:sparkles" class="mr-1.5 h-4 w-4" /> Start
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>

    <!-- Move dialog -->
    <Dialog :open="!!moveTarget" @update:open="(v) => !v && !saving.active.value && (moveTarget = null, moveNav = null)">
      <AppDialogContent>
        <DialogHeader>
          <DialogTitle>Move “{{ moveTarget?.name }}”</DialogTitle>
          <DialogDescription>Choose a destination folder.</DialogDescription>
        </DialogHeader>
        <div v-if="moveNav" class="rounded-xl border" :inert="saving.active.value || undefined">
          <div class="flex items-center gap-1 border-b px-3 py-2 text-xs text-muted-foreground">
            <template v-for="(c, i) in moveNav.crumb" :key="c.id">
              <Icon v-if="i > 0" name="lucide:chevron-right" class="h-3 w-3 opacity-50" />
              <!-- allow-raw-button: a breadcrumb text link -->
              <!-- allow-shape: a breadcrumb text link -->
              <button class="rounded px-1 py-0.5 hover:bg-muted hover:text-foreground" @click="loadMoveNav(c.id)">
                {{ i === 0 ? "Files" : c.name }}
              </button>
            </template>
          </div>
          <div class="max-h-60 overflow-y-auto p-1">
            <p v-if="!moveNav.folders.length" class="px-3 py-6 text-center text-sm text-muted-foreground">No subfolders here.</p>
            <!-- allow-raw-button: a folder row -->
            <!-- allow-shape: a folder row -->
            <button
              v-for="folder in moveNav.folders"
              :key="folder.id"
              class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-muted"
              :disabled="folder.id === moveTarget?.id"
              :class="folder.id === moveTarget?.id ? 'cursor-not-allowed opacity-40' : ''"
              @click="loadMoveNav(folder.id)"
            >
              <Icon name="lucide:folder" class="h-4 w-4 text-amber-600 dark:text-amber-400" />
              {{ folder.name }}
              <Icon name="lucide:chevron-right" class="ml-auto h-4 w-4 opacity-40" />
            </button>
          </div>
        </div>
        <DialogFooter class="items-center sm:justify-between">
          <span class="text-sm text-muted-foreground">
            Destination: <span class="font-medium text-foreground">{{ moveNav?.crumb?.at(-1)?.name === undefined ? 'Files' : (moveNav?.crumb?.length === 1 ? 'Files' : moveNav?.crumb?.at(-1)?.name) }}</span>
          </span>
          <div class="flex gap-2">
            <AppButton variant="ghost" :disabled="saving.active.value" @click="moveTarget = null; moveNav = null">Cancel</AppButton>
            <AppButton :saving="saving.is('move')" saving-label="Moving…" :disabled="moveNav?.id === moveTarget?.id" @click="confirmMove">Move here</AppButton>
          </div>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>

    <!-- Sharing dialog -->
    <AppBottomSheet
      v-model:open="showSharing"
      title="Library sharing"
      description="Choose who can browse the organization's file library. Members can always see files they uploaded themselves."
      size="md"
    >
        <form id="storage-sharing" :ref="saving.root" class="space-y-2" @submit.prevent="saveSharing">
          <label
            v-for="opt in SHARING_OPTIONS"
            :key="opt.value"
            class="flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition hover:bg-muted/40"
            :class="browseAccess === opt.value ? 'border-primary ring-1 ring-primary' : ''"
          >
            <input v-model="browseAccess" type="radio" :value="opt.value" class="mt-1" />
            <div>
              <p class="text-sm font-medium">{{ opt.label }}</p>
              <p class="text-xs text-muted-foreground">{{ opt.hint }}</p>
            </div>
          </label>
        </form>
        <template #footer>
          <AppButton type="button" variant="ghost" @click="showSharing = false">Cancel</AppButton>
          <AppButton type="submit" form="storage-sharing" :saving="saving.is('sharing')">Save</AppButton>
        </template>
    </AppBottomSheet>

    <!-- Preview drawer -->
    <Sheet :open="!!previewFile" @update:open="(v) => !v && (previewFile = null)">
      <AppSheetContent side="right" class="w-full sm:max-w-md">
        <template v-if="previewFile">
          <AppSheetHeader>
            <AppSheetTitle class="truncate pr-6">{{ fileLabel(previewFile) }}</AppSheetTitle>
          </AppSheetHeader>
          <div class="mt-4 grid place-items-center overflow-hidden rounded-xl bg-muted/50 p-2">
            <img
              v-if="isImage(previewFile.type)"
              :src="thumbUrl(previewFile, 'w960')"
              :alt="fileLabel(previewFile)"
              class="max-h-72 w-full rounded-lg object-contain"
            />
            <div v-else class="grid h-44 w-full place-items-center">
              <Icon :name="iconForKind(fileKind(previewFile.type, previewFile.filename_download))" class="h-16 w-16" :class="colorForKind(fileKind(previewFile.type, previewFile.filename_download))" />
            </div>
          </div>
          <dl class="mt-4 space-y-2 text-sm">
            <div class="flex justify-between"><dt class="text-muted-foreground">Type</dt><dd class="font-medium">{{ previewFile.type || "—" }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted-foreground">Size</dt><dd class="font-medium">{{ formatFileSize(previewFile.filesize) }}</dd></div>
            <div v-if="previewFile.width" class="flex justify-between"><dt class="text-muted-foreground">Dimensions</dt><dd class="font-medium">{{ previewFile.width }}×{{ previewFile.height }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted-foreground">Uploaded</dt><dd class="font-medium">{{ relativeDate(previewFile.uploaded_on) }}</dd></div>
          </dl>
          <div class="mt-5 flex flex-wrap gap-2">
            <AppButton as-child variant="outline" size="sm">
              <a :href="downloadUrl(previewFile)" target="_blank" rel="noopener"><Icon name="lucide:download" class="mr-1.5 h-4 w-4" />Download</a>
            </AppButton>
            <AppButton variant="outline" size="sm" @click="copyLink(previewFile)">
              <Icon :name="copiedId === previewFile.id ? 'lucide:check' : 'lucide:link'" class="mr-1.5 h-4 w-4" />
              {{ copiedId === previewFile.id ? "Copied" : "Copy link" }}
            </AppButton>
            <template v-if="canManage">
              <AppButton v-if="isOptimizable(previewFile)" variant="outline" size="sm" @click="startOptimize(previewFile)"><Icon name="lucide:sparkles" class="mr-1.5 h-4 w-4" />Optimize</AppButton>
              <AppButton variant="outline" size="sm" @click="startRename('file', previewFile.id, fileLabel(previewFile))"><Icon name="lucide:pencil" class="mr-1.5 h-4 w-4" />Rename</AppButton>
              <AppButton variant="outline" size="sm" @click="startMove('file', previewFile.id, fileLabel(previewFile))"><Icon name="lucide:folder-input" class="mr-1.5 h-4 w-4" />Move</AppButton>
              <AppButton variant="destructive" size="sm" @click="startDelete('file', previewFile.id, fileLabel(previewFile))"><Icon name="lucide:trash-2" class="mr-1.5 h-4 w-4" />Delete</AppButton>
            </template>
          </div>
        </template>
      </AppSheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
