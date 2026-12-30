<script setup lang="ts">
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, fitForUpload } from "#core/app/utils/photo-upload";
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { useEditor, EditorContent } from "@tiptap/vue-3";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import Link from "@tiptap/extension-link";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { leaveEditor, passEscape } from "#core/shared/escape-passthrough";
import type { DirectusFile, DirectusFolder } from "#core/types/directus";

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    placeholder?: string;
    editable?: boolean;
    folderId?: string | null;
    /** The phone notice's toolbar (W9.1): bold, italic, lists and a link, nothing that lays out a page. */
    plain?: boolean;
  }>(),
  {
    modelValue: "",
    placeholder: "Start typing...",
    editable: true,
    folderId: null,
    plain: false,
  }
);

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
}>();

const config = useRuntimeConfig();
const filesComposable = useDirectusFiles();
const foldersComposable = useDirectusFolders();

// True once the editor has held focus, i.e. once there is a cursor to honour.
let hadFocus = false;

const editor = useEditor({
  content: props.modelValue,
  editable: props.editable,
  extensions: [
    StarterKit.configure({
      heading: {
        levels: [1, 2, 3],
      },
    }),
    Placeholder.configure({
      placeholder: props.placeholder,
    }),
    Underline,
    TextAlign.configure({
      types: ["heading", "paragraph"],
    }),
    Link.configure({
      openOnClick: false,
      HTMLAttributes: {
        class: "text-primary underline",
      },
    }),
    TextStyle,
    Color,
    Highlight.configure({
      multicolor: true,
    }),
    Image.configure({
      inline: false,
      allowBase64: false,
      HTMLAttributes: {
        class: "tiptap-image",
      },
    }),
    Table.configure({
      resizable: true,
      HTMLAttributes: {
        class: "tiptap-table",
      },
    }),
    TableRow,
    TableHeader,
    TableCell,
  ],
  editorProps: {
    // ProseMirror prevents every Escape, so the panel or sheet around the
    // editor would never see one as unused (core/shared/escape-passthrough.ts).
    // Same rule as ChannelEditor: empty, the key is the surface's; with text,
    // leave the field and keep the draft, and the next Escape closes.
    handleKeyDown: (view, event) => {
      if (event.key !== "Escape") return false;
      if (editor.value?.isEmpty) {
        passEscape(event);
        return false;
      }
      leaveEditor(view.dom);
      return true;
    },
  },
  onFocus: () => {
    hadFocus = true;
  },
  onUpdate: ({ editor }) => {
    emit("update:modelValue", editor.getHTML());
  },
});

/**
 * Insert text at the cursor (replacing any selection). Before the editor has
 * ever had focus there is no cursor, so it goes at the end of the last paragraph.
 */
const insertText = (text: string) => {
  const ed = editor.value;
  if (!ed) return;
  const chain = ed.chain();
  (hadFocus ? chain.focus() : chain.focus("end")).insertContent(text).run();
};
defineExpose({ insertText });

// Watch for external changes to modelValue
watch(
  () => props.modelValue,
  (newValue) => {
    if (editor.value && newValue !== editor.value.getHTML()) {
      editor.value.commands.setContent(newValue, { emitUpdate: false });
    }
  }
);

// Watch for editable changes
watch(
  () => props.editable,
  (newValue) => {
    if (editor.value) {
      editor.value.setEditable(newValue);
    }
  }
);

onBeforeUnmount(() => {
  editor.value?.destroy();
});

// Link dialog state
const showLinkDialog = ref(false);
const linkUrl = ref("");

const setLink = () => {
  if (!editor.value) return;

  if (linkUrl.value === "") {
    editor.value.chain().focus().extendMarkRange("link").unsetLink().run();
  } else {
    editor.value
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: linkUrl.value })
      .run();
  }
  showLinkDialog.value = false;
  linkUrl.value = "";
};

const openLinkDialog = () => {
  if (!editor.value) return;
  const previousUrl = editor.value.getAttributes("link").href;
  linkUrl.value = previousUrl || "";
  showLinkDialog.value = true;
};

// File upload state
const fileInput = ref<HTMLInputElement | null>(null);
// allow-saving-state: a file upload into the text, not a save; the form around it saves
const isUploading = ref(false);
/** A photo being redrawn to fit the 4 MB upload cap (fitForUpload). */
const preparingPhoto = ref(false);

const triggerFileUpload = () => {
  fileInput.value?.click();
};

const handleFileUpload = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const picked = input.files?.[0];

  if (!picked || !editor.value) return;

  // Validate file type (images only for now)
  if (!picked.type.startsWith("image/")) {
    toast.error("Please select an image file");
    return;
  }

  isUploading.value = true;

  try {
    // One upload is one Vercel request (4.5 MB): a photo over 4 MB, or a
    // HEIC, is redrawn as a JPEG that fits first. What is written here may be
    // emailed (the email and notice composers), and Outlook and Gmail don't
    // render WebP: a WebP is redrawn too, as a PNG when it has clear parts.
    const ready = await fitForUpload(picked, { types: ["image/jpeg", "image/png", "image/gif"], emailSafe: true, preparing: preparingPhoto });
    if (ready.error) {
      toast.error(ready.error);
      return;
    }
    const file = ready.file;
    // Upload to Directus with organization folder
    const result = await filesComposable.upload(file, {
      title: file.name,
      folder: props.folderId || undefined,
    });

    if (result && typeof result === "object" && "id" in result) {
      // Get the file URL
      const fileUrl = filesComposable.getUrl(result.id as string);

      if (fileUrl) {
        // Insert image into editor
        editor.value.chain().focus().setImage({ src: fileUrl }).run();
      }
    }
  } catch (error) {
    console.error("Failed to upload file:", error);
    toast.error("Failed to upload file. Please try again.");
  } finally {
    isUploading.value = false;
    // Reset file input
    if (input) input.value = "";
  }
};

// File browser dialog state
const showFileBrowser = ref(false);
const browseFiles = ref<DirectusFile[]>([]);
const browseFolders = ref<DirectusFolder[]>([]);
const currentBrowseFolder = ref<string | null>(null);
const folderPath = ref<{ id: string | null; name: string }[]>([]);
const isLoadingFiles = ref(false);
const fileSearchQuery = ref("");

const openFileBrowser = async () => {
  showFileBrowser.value = true;
  currentBrowseFolder.value = props.folderId || null;
  folderPath.value = [{ id: props.folderId || null, name: "Root" }];
  await loadFilesAndFolders();
};

const loadFilesAndFolders = async () => {
  isLoadingFiles.value = true;
  try {
    // Load files in current folder
    const filesResult = await filesComposable.listByFolder(
      currentBrowseFolder.value,
      {
        fields: [
          "id",
          "title",
          "filename_download",
          "type",
          "filesize",
          "width",
          "height",
        ],
        sort: ["-created_on"],
        limit: 100,
      }
    );
    browseFiles.value = (filesResult as DirectusFile[]) || [];

    // Load subfolders
    const foldersResult = await foldersComposable.getByParent(
      currentBrowseFolder.value
    );
    browseFolders.value = (foldersResult as DirectusFolder[]) || [];
  } catch (error) {
    console.error("Failed to load files:", error);
  } finally {
    isLoadingFiles.value = false;
  }
};

const navigateToFolder = async (
  folderId: string | null,
  folderName: string
) => {
  currentBrowseFolder.value = folderId;

  // Update path
  const existingIndex = folderPath.value.findIndex((f) => f.id === folderId);
  if (existingIndex >= 0) {
    // Navigating back in path
    folderPath.value = folderPath.value.slice(0, existingIndex + 1);
  } else {
    // Navigating into subfolder
    folderPath.value.push({ id: folderId, name: folderName });
  }

  await loadFilesAndFolders();
};

const selectFile = (file: DirectusFile) => {
  if (!editor.value || !file.id) return;

  const fileUrl = filesComposable.getUrl(file.id);

  if (fileUrl) {
    // Check if it's an image
    if (file.type?.startsWith("image/")) {
      editor.value.chain().focus().setImage({ src: fileUrl }).run();
    } else {
      // For non-images, insert as a link
      const fileName = file.title || file.filename_download || "Download";
      editor.value
        .chain()
        .focus()
        .insertContent(`<a href="${fileUrl}" target="_blank">${fileName}</a>`)
        .run();
    }
  }

  showFileBrowser.value = false;
};

const filteredFiles = computed(() => {
  if (!fileSearchQuery.value) return browseFiles.value;

  const query = fileSearchQuery.value.toLowerCase();
  return browseFiles.value.filter(
    (file) =>
      file.title?.toLowerCase().includes(query) ||
      file.filename_download?.toLowerCase().includes(query)
  );
});

const formatFileSize = (bytes: number | null | undefined): string => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const isImageFile = (file: DirectusFile): boolean => {
  return file.type?.startsWith("image/") || false;
};

const getFileThumbnail = (file: DirectusFile): string | null => {
  if (!file.id || !isImageFile(file)) return null;
  return filesComposable.getUrl(file.id, {
    width: 80,
    height: 80,
    fit: "cover",
  });
};

const getFileIcon = (file: DirectusFile): string => {
  const type = file.type || "";
  if (type.startsWith("image/")) return "lucide:image";
  if (type.includes("pdf")) return "lucide:file-text";
  if (type.includes("word") || type.includes("document"))
    return "lucide:file-text";
  if (type.includes("excel") || type.includes("spreadsheet"))
    return "lucide:file-spreadsheet";
  return "lucide:file";
};
</script>

<template>
  <div class="tiptap-editor border rounded-lg overflow-hidden bg-background">
    <!-- The plain toolbar (the phone notice): marks, lists and a link only -->
    <div
      v-if="editor && plain"
      class="tiptap-toolbar flex flex-wrap items-center gap-0.5 p-2 border-b t-bg-alt"
      data-testid="tiptap-plain-toolbar"
    >
      <AppButton type="button" variant="ghost" size="sm" :class="{ 'app-btn-on': editor.isActive('bold') }" title="Bold" aria-label="Bold" @click="editor.chain().focus().toggleBold().run()">
        <Icon name="lucide:bold" class="w-4 h-4" />
      </AppButton>
      <AppButton type="button" variant="ghost" size="sm" :class="{ 'app-btn-on': editor.isActive('italic') }" title="Italic" aria-label="Italic" @click="editor.chain().focus().toggleItalic().run()">
        <Icon name="lucide:italic" class="w-4 h-4" />
      </AppButton>
      <AppButton type="button" variant="ghost" size="sm" :class="{ 'app-btn-on': editor.isActive('bulletList') }" title="Bullet List" aria-label="Bullet List" @click="editor.chain().focus().toggleBulletList().run()">
        <Icon name="lucide:list" class="w-4 h-4" />
      </AppButton>
      <AppButton type="button" variant="ghost" size="sm" :class="{ 'app-btn-on': editor.isActive('orderedList') }" title="Numbered List" aria-label="Numbered List" @click="editor.chain().focus().toggleOrderedList().run()">
        <Icon name="lucide:list-ordered" class="w-4 h-4" />
      </AppButton>
      <AppButton type="button" variant="ghost" size="sm" :class="{ 'app-btn-on': editor.isActive('link') }" title="Add Link" aria-label="Add Link" @click="openLinkDialog">
        <Icon name="lucide:link" class="w-4 h-4" />
      </AppButton>
    </div>
    <!-- Toolbar -->
    <div
      v-else-if="editor"
      class="tiptap-toolbar flex flex-wrap items-center gap-0.5 p-2 border-b t-bg-alt"
    >
      <!-- Text Formatting -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('bold') }"
          @click="editor.chain().focus().toggleBold().run()"
          title="Bold"
        >
          <Icon name="lucide:bold" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('italic') }"
          @click="editor.chain().focus().toggleItalic().run()"
          title="Italic"
        >
          <Icon name="lucide:italic" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('underline') }"
          @click="editor.chain().focus().toggleUnderline().run()"
          title="Underline"
        >
          <Icon name="lucide:underline" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('strike') }"
          @click="editor.chain().focus().toggleStrike().run()"
          title="Strikethrough"
        >
          <Icon name="lucide:strikethrough" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Headings -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('heading', { level: 1 }) }"
          @click="editor.chain().focus().toggleHeading({ level: 1 }).run()"
          title="Heading 1"
        >
          <Icon name="lucide:heading-1" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('heading', { level: 2 }) }"
          @click="editor.chain().focus().toggleHeading({ level: 2 }).run()"
          title="Heading 2"
        >
          <Icon name="lucide:heading-2" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('heading', { level: 3 }) }"
          @click="editor.chain().focus().toggleHeading({ level: 3 }).run()"
          title="Heading 3"
        >
          <Icon name="lucide:heading-3" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Lists -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('bulletList') }"
          @click="editor.chain().focus().toggleBulletList().run()"
          title="Bullet List"
        >
          <Icon name="lucide:list" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('orderedList') }"
          @click="editor.chain().focus().toggleOrderedList().run()"
          title="Numbered List"
        >
          <Icon name="lucide:list-ordered" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Text Alignment -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive({ textAlign: 'left' }) }"
          @click="editor.chain().focus().setTextAlign('left').run()"
          title="Align Left"
        >
          <Icon name="lucide:align-left" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive({ textAlign: 'center' }) }"
          @click="editor.chain().focus().setTextAlign('center').run()"
          title="Align Center"
        >
          <Icon name="lucide:align-center" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive({ textAlign: 'right' }) }"
          @click="editor.chain().focus().setTextAlign('right').run()"
          title="Align Right"
        >
          <Icon name="lucide:align-right" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Link & Extras -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('link') }"
          @click="openLinkDialog"
          title="Add Link"
        >
          <Icon name="lucide:link" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :class="{ 'app-btn-on': editor.isActive('blockquote') }"
          @click="editor.chain().focus().toggleBlockquote().run()"
          title="Quote"
        >
          <Icon name="lucide:quote" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          @click="editor.chain().focus().setHorizontalRule().run()"
          title="Horizontal Rule"
        >
          <Icon name="lucide:minus" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Image & File Upload -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :disabled="isUploading"
          @click="triggerFileUpload"
          :title="preparingPhoto ? PREPARING_PHOTO : 'Upload Image'"
        >
          <Icon
            v-if="isUploading"
            name="lucide:loader-2"
            class="w-4 h-4 animate-spin"
          />
          <Icon v-else name="lucide:image-plus" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          @click="openFileBrowser"
          title="Browse Files"
        >
          <Icon name="lucide:folder-open" class="w-4 h-4" />
        </AppButton>
        <input
          ref="fileInput"
          type="file"
          accept="image/*"
          class="hidden"
          @change="handleFileUpload"
        />
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Table -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          @click="editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()"
          title="Insert Table"
        >
          <Icon name="lucide:table" class="w-4 h-4" />
        </AppButton>
        <AppButton
          v-if="editor.can().addColumnAfter()"
          type="button"
          variant="ghost"
          size="sm"
          @click="editor.chain().focus().addColumnAfter().run()"
          title="Add Column"
        >
          <Icon name="lucide:columns-3" class="w-4 h-4" />
        </AppButton>
        <AppButton
          v-if="editor.can().addRowAfter()"
          type="button"
          variant="ghost"
          size="sm"
          @click="editor.chain().focus().addRowAfter().run()"
          title="Add Row"
        >
          <Icon name="lucide:rows-3" class="w-4 h-4" />
        </AppButton>
        <AppButton
          v-if="editor.can().deleteTable()"
          type="button"
          variant="ghost"
          size="sm"
          @click="editor.chain().focus().deleteTable().run()"
          title="Delete Table"
        >
          <Icon name="lucide:trash-2" class="w-4 h-4" />
        </AppButton>
      </div>

      <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-6" />

      <!-- Undo/Redo -->
      <div class="flex items-center gap-0.5">
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :disabled="!editor.can().undo()"
          @click="editor.chain().focus().undo().run()"
          title="Undo"
        >
          <Icon name="lucide:undo" class="w-4 h-4" />
        </AppButton>
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          :disabled="!editor.can().redo()"
          @click="editor.chain().focus().redo().run()"
          title="Redo"
        >
          <Icon name="lucide:redo" class="w-4 h-4" />
        </AppButton>
      </div>
    </div>

    <!-- Editor Content -->
    <EditorContent :editor="editor" class="tiptap-content" />

    <!-- Link Dialog — allow-form-dialog: a one-field link prompt over the editor, not a record form -->
    <Dialog v-model:open="showLinkDialog">
      <AppDialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Insert Link</DialogTitle>
          <DialogDescription>
            Enter the URL for the link. Leave empty to remove the link.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-4">
          <div class="space-y-2">
            <Label for="link-url">URL</Label>
            <AppInput
              id="link-url"
              v-model="linkUrl"
              placeholder="https://example.com"
              @keydown.enter.prevent="setLink"
            />
          </div>
        </div>
        <DialogFooter>
          <AppButton variant="outline" @click="showLinkDialog = false">
            Cancel
          </AppButton>
          <AppButton @click="setLink"> Apply </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>

    <!-- File Browser Dialog — allow-form-dialog: a file picker (its search box filters), not a record form -->
    <Dialog v-model:open="showFileBrowser">
      <AppDialogContent class="sm:max-w-3xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Browse Files</DialogTitle>
          <DialogDescription>
            Select a file to insert into your email. Images will be embedded,
            other files will be inserted as links.
          </DialogDescription>
        </DialogHeader>

        <!-- Breadcrumb Navigation -->
        <div class="flex items-center gap-1 text-sm border-b pb-2">
          <template v-for="(folder, index) in folderPath" :key="folder.id">
            <!-- allow-raw-button: a breadcrumb segment, styled as a link -->
            <button
              type="button"
              class="hover:text-primary hover:underline"
              :class="{ 'font-medium': index === folderPath.length - 1 }"
              @click="navigateToFolder(folder.id, folder.name)"
            >
              {{ folder.name }}
            </button>
            <Icon
              v-if="index < folderPath.length - 1"
              name="lucide:chevron-right"
              class="w-4 h-4 t-text-muted"
            />
          </template>
        </div>

        <!-- Search -->
        <div class="relative">
          <Icon
            name="lucide:search"
            class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 t-text-muted"
          />
          <AppInput
            v-model="fileSearchQuery"
            placeholder="Search files..."
            class="pl-9"
          />
        </div>

        <!-- File Grid -->
        <div class="flex-1 overflow-y-auto min-h-[300px]">
          <div
            v-if="isLoadingFiles"
            class="flex items-center justify-center h-full"
          >
            <Icon
              name="lucide:loader-2"
              class="w-8 h-8 animate-spin t-text-muted"
            />
          </div>

          <div
            v-else-if="browseFolders.length === 0 && filteredFiles.length === 0"
            class="flex flex-col items-center justify-center h-full t-text-muted"
          >
            <Icon name="lucide:folder-x" class="w-12 h-12 mb-2" />
            <!-- allow-bare-empty: an empty folder inside the file-picker dialog, not a page's collection -->
            <p>No files found in this folder</p>
          </div>

          <div
            v-else
            class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-1"
          >
            <!-- Folders — allow-raw-button: a folder tile in the picker grid -->
            <!-- allow-shape: a folder tile in the picker grid -->
            <button
              v-for="folder in browseFolders"
              :key="folder.id"
              type="button"
              class="flex flex-col items-center p-3 rounded-lg border hover:t-bg-alt hover:t-border-accent transition-colors"
              @click="navigateToFolder(folder.id, folder.name || 'Folder')"
            >
              <Icon name="lucide:folder" class="w-10 h-10 text-warning mb-2" />
              <span class="text-sm text-center truncate w-full">
                {{ folder.name || "Folder" }}
              </span>
            </button>

            <!-- Files — allow-raw-button: a file tile in the picker grid -->
            <!-- allow-shape: a file tile in the picker grid -->
            <button
              v-for="file in filteredFiles"
              :key="file.id"
              type="button"
              class="flex flex-col items-center p-3 rounded-lg border hover:t-bg-alt hover:border-primary transition-colors group"
              @click="selectFile(file)"
            >
              <!-- Thumbnail or Icon -->
              <div
                class="w-16 h-16 mb-2 flex items-center justify-center rounded overflow-hidden t-bg-subtle"
              >
                <img
                  v-if="getFileThumbnail(file)"
                  :src="getFileThumbnail(file)!"
                  :alt="file.title || file.filename_download || ''"
                  class="w-full h-full object-cover"
                />
                <Icon
                  v-else
                  :name="getFileIcon(file)"
                  class="w-8 h-8 t-text-muted"
                />
              </div>
              <span
                class="text-sm text-center truncate w-full group-hover:text-primary"
              >
                {{ file.title || file.filename_download || "File" }}
              </span>
              <span class="text-xs t-text-muted">
                {{ formatFileSize(file.filesize) }}
              </span>
            </button>
          </div>
        </div>

        <DialogFooter>
          <AppButton variant="outline" @click="showFileBrowser = false">
            Cancel
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>
  </div>
</template>

<style>
@reference "#core/app/assets/css/tailwind.css";
.tiptap-content .tiptap {
  @apply p-4 min-h-[200px] focus:outline-none;
}

.tiptap-content .tiptap p.is-editor-empty:first-child::before {
  @apply float-left h-0 pointer-events-none;
  color: var(--theme-text-muted);
  content: attr(data-placeholder);
}

.tiptap-content .tiptap h1 {
  @apply text-2xl font-bold mb-4;
}

.tiptap-content .tiptap h2 {
  @apply text-xl font-bold mb-3;
}

.tiptap-content .tiptap h3 {
  @apply text-lg font-bold mb-2;
}

.tiptap-content .tiptap p {
  @apply mb-2;
}

.tiptap-content .tiptap ul {
  @apply list-disc ml-6 mb-2;
}

.tiptap-content .tiptap ol {
  @apply list-decimal ml-6 mb-2;
}

.tiptap-content .tiptap blockquote {
  @apply border-l-4 pl-4 italic my-4;
  border-color: var(--theme-border-secondary);
  color: var(--theme-text-secondary);
}

.tiptap-content .tiptap hr {
  @apply my-4;
  border-color: var(--theme-border-primary);
}

.tiptap-content .tiptap a {
  @apply underline cursor-pointer;
  color: var(--primary);
}

.tiptap-content .tiptap strong {
  @apply font-bold;
}

.tiptap-content .tiptap em {
  @apply italic;
}

.tiptap-content .tiptap u {
  @apply underline;
}

.tiptap-content .tiptap s {
  @apply line-through;
}

.tiptap-content .tiptap img.tiptap-image {
  @apply max-w-full h-auto rounded-lg my-4;
}

.tiptap-content .tiptap img.ProseMirror-selectednode {
  @apply outline outline-2 outline-offset-2;
  outline-color: var(--primary);
}

/* Table styles */
.tiptap-content .tiptap table {
  @apply border-collapse w-full my-4;
}

.tiptap-content .tiptap table td,
.tiptap-content .tiptap table th {
  @apply border p-2 min-w-[100px];
  border-color: var(--theme-border-secondary);
}

.tiptap-content .tiptap table th {
  @apply font-semibold text-left;
  background-color: var(--theme-bg-tertiary);
}

.tiptap-content .tiptap table .selectedCell {
  background-color: var(--theme-bg-tertiary);
}

.tiptap-content .tiptap .tableWrapper {
  @apply overflow-x-auto my-4;
}

/* Column resize handle */
.tiptap-content .tiptap .column-resize-handle {
  @apply absolute top-0 w-1 cursor-col-resize;
  background-color: var(--theme-text-muted);
  right: -2px;
  bottom: -2px;
}

.tiptap-content .tiptap .resize-cursor {
  cursor: col-resize;
}
</style>
