<script setup lang="ts">
interface TreeNode {
  id: string;
  name: string;
  type: "folder" | "file";
  parent: string | null;
  children?: TreeNode[];
  data?: any;
  expanded?: boolean;
}

interface Props {
  node: TreeNode;
  level?: number;
  draggedItem?: any;
  draggedItemType?: string | null;
  dragOverItem?: string | null;
  editingId?: string | null;
  /** The page's row saves: a rename in flight, and the name it is saving. */
  savingNames?: Pick<ReturnType<typeof useSaving>, "is" | "choice">;
  selectedIds?: Set<string>;
  selectionMode?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  level: 0,
  draggedItem: null,
  draggedItemType: null,
  dragOverItem: null,
  editingId: null,
  savingNames: undefined,
  selectedIds: () => new Set<string>(),
  selectionMode: false,
});

const emit = defineEmits<{
  toggle: [id: string];
  startDrag: [item: any, type: "file" | "folder"];
  endDrag: [];
  dragOver: [id: string, event: DragEvent];
  dragLeave: [];
  drop: [id: string, event: DragEvent];
  deleteFolder: [id: string];
  deleteDocument: [id: string];
  createSubfolder: [id: string];
  uploadToFolder: [id: string];
  viewDocument: [doc: any];
  renameFolder: [id: string, newName: string];
  renameDocument: [id: string, newName: string];
  startEdit: [id: string];
  cancelEdit: [];
  toggleSelect: [id: string, doc: any];
  editDocument: [doc: any];
  publishDocument: [doc: any];
}>();

const isExpanded = computed(() => props.node.expanded);
const hasChildren = computed(
  () => props.node.children && props.node.children.length > 0
);
const isDragOver = computed(() => props.dragOverItem === props.node.id);
const isSaving = computed(() => !!props.savingNames?.is(props.node.id));
const isEditing = computed(() => props.editingId === props.node.id && !isSaving.value);
const shownName = computed(() => props.savingNames?.choice(props.node.id, props.node.name) ?? props.node.name);
const isSelected = computed(() => props.selectedIds.has(props.node.id));
const indentStyle = computed(() => ({
  paddingLeft: `${props.level * 40}px`,
}));

const toggleSelection = () => {
  if (props.node.type === "file") {
    emit("toggleSelect", props.node.id, props.node.data);
  }
};

const editName = ref("");
const editInput = ref<HTMLInputElement | null>(null);

const startEditing = () => {
  editName.value = props.node.name;
  emit("startEdit", props.node.id);
  nextTick(() => {
    editInput.value?.focus();
    editInput.value?.select();
  });
};

// Enter, then the blur as the field leaves: one rename. The page closes the
// editor once it is saved; refused, the field comes back with the typed name.
const saveEdit = () => {
  if (!isEditing.value) return;
  const name = editName.value.trim();
  if (!name || name === props.node.name) return emit("cancelEdit");
  if (props.node.type === "folder") emit("renameFolder", props.node.id, name);
  else emit("renameDocument", props.node.id, name);
};
watch(isEditing, (on) => on && nextTick(() => editInput.value?.focus()));

const cancelEditing = () => {
  editName.value = "";
  emit("cancelEdit");
};

// Get the display date with priority: date_published > date_updated > date_created
const displayDate = computed(() => {
  if (props.node.type !== "file" || !props.node.data) return null;

  const data = props.node.data;

  // Priority 1: date_published
  if (data.date_published) {
    return new Date(data.date_published).toLocaleDateString();
  }

  // Priority 2: date_updated
  if (data.date_updated) {
    return new Date(data.date_updated).toLocaleDateString();
  }

  // Priority 3: date_created (default, should always exist)
  if (data.date_created) {
    return new Date(data.date_created).toLocaleDateString();
  }

  return "No date";
});
</script>

<template>
  <div>
    <!-- Folder or File Item -->
    <div
      :draggable="true"
      @dragstart="
        emit(
          'startDrag',
          node.type === 'folder' ? node.data : node.data,
          node.type
        )
      "
      @dragend="emit('endDrag')"
      @dragover="
        node.type === 'folder' ? emit('dragOver', node.id, $event) : null
      "
      @dragleave="emit('dragLeave')"
      @drop="node.type === 'folder' ? emit('drop', node.id, $event) : null"
      :style="indentStyle"
      class="group flex items-center gap-2 px-3 py-2 rounded cursor-pointer transition-colors"
      :class="{
        'bg-blue-50 border border-blue-300':
          isDragOver && node.type === 'folder',
        'bg-blue-100 border border-blue-200':
          isSelected && node.type === 'file',
        't-bg-alt': !isDragOver && !isSelected,
        // Unlayered, so it would replace the blue tints while hovered.
        'hover:t-bg-subtle': !(isDragOver && node.type === 'folder') && !(isSelected && node.type === 'file'),
      }"
    >
      <!-- Expand/Collapse Button (only for folders with children) -->
      <!-- allow-raw-button: the disclosure chevron of a tree row -->
      <button
        v-if="node.type === 'folder' && hasChildren"
        @click.stop="emit('toggle', node.id)"
        :aria-label="isExpanded ? 'Collapse folder' : 'Expand folder'"
        class="w-4 h-4 flex items-center justify-center rounded-full t-text-muted hover:t-text"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          class="w-3 h-3 transition-transform"
          :class="{ 'rotate-90': isExpanded }"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M9 5l7 7-7 7"
          />
        </svg>
      </button>
      <div v-else-if="node.type === 'folder'" class="w-4"></div>

      <!-- Checkbox for files (selection mode) -->
      <div
        v-if="node.type === 'file' && selectionMode"
        class="flex-shrink-0"
        @click.stop="toggleSelection"
      >
        <Checkbox :model-value="isSelected" />
      </div>

      <!-- Icon -->
      <div class="flex-shrink-0">
        <!-- Folder Icon -->
        <svg
          v-if="node.type === 'folder'"
          xmlns="http://www.w3.org/2000/svg"
          class="h-5 w-5"
          :class="isExpanded ? 'text-amber-500' : 'text-amber-400'"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
          />
        </svg>

        <!-- File Icon -->
        <svg
          v-else
          xmlns="http://www.w3.org/2000/svg"
          class="h-4 w-4 t-text-muted"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
          />
        </svg>
      </div>

      <!-- Name -->
      <input
        v-if="isEditing"
        v-model="editName"
        @keyup.enter="saveEdit"
        @keyup.esc="cancelEditing"
        @blur="saveEdit"
        class="flex-1 text-sm px-2 py-1 border border-primary rounded focus:outline-none focus:ring-2 focus:ring-primary"
        :class="node.type === 'folder' ? 'font-medium' : ''"
        ref="editInput"
        @click.stop
      />
      <span
        v-else
        @dblclick="startEditing"
        class="flex-1 text-sm truncate cursor-pointer"
        :class="node.type === 'folder' ? 'font-medium' : ''"
        :title="'Double-click to rename'"
      >
        {{ shownName }}
      </span>

      <!-- Document metadata -->
      <div v-if="node.type === 'file'" class="flex items-center gap-2">
        <span class="text-xs px-2 py-0.5 t-bg-subtle rounded">
          {{ node.data.document_category?.name }}
        </span>
        <span class="text-xs t-text-muted">
          {{ displayDate }}
        </span>
      </div>

      <!-- Actions -->
      <div
        class="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <!-- Folder Actions -->
        <template v-if="node.type === 'folder'">
          <AppButton
            @click.stop="emit('uploadToFolder', node.id)"
            variant="ghost"
            size="icon-xs"
            class="hover:bg-blue-100"
            title="Upload to this folder"
            aria-label="Upload to this folder"
          >
            <Icon name="heroicons:cloud-arrow-up" class="size-4 text-blue-600" />
          </AppButton>
          <AppButton
            @click.stop="emit('createSubfolder', node.id)"
            variant="ghost"
            size="icon-xs"
            class="hover:t-bg-subtle"
            title="Create subfolder"
            aria-label="Create subfolder"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              class="size-4 t-text-secondary"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M12 4v16m8-8H4"
              />
            </svg>
          </AppButton>
          <AppButton
            @click.stop="emit('deleteFolder', node.id)"
            variant="ghost"
            size="icon-xs"
            class="hover:bg-red-100"
            title="Delete folder"
            aria-label="Delete folder"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              class="size-4 text-red-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
              />
            </svg>
          </AppButton>
        </template>

        <!-- File Actions -->
        <template v-else>
          <AppButton
            v-if="node.data?.status === 'draft'"
            @click.stop="emit('publishDocument', node.data)"
            variant="ghost"
            size="icon-xs"
            class="hover:t-bg-subtle"
            title="Publish document"
            aria-label="Publish document"
            data-testid="tree-publish-document"
          >
            <Icon name="lucide:send" class="size-4 t-text-secondary" />
          </AppButton>
          <AppButton
            @click.stop="emit('editDocument', node.data)"
            variant="ghost"
            size="icon-xs"
            class="hover:bg-blue-100"
            title="Edit document metadata"
            aria-label="Edit document metadata"
          >
            <Icon name="heroicons:pencil-square" class="size-4 text-blue-600" />
          </AppButton>
          <AppButton
            v-if="node.data?.file"
            @click.stop="emit('viewDocument', node.data)"
            variant="ghost"
            size="icon-xs"
            class="hover:t-bg-subtle"
            title="Download document"
            aria-label="Download document"
          >
            <Icon name="i-lucide-download" class="size-4 t-text-secondary" />
          </AppButton>
          <AppButton
            @click.stop="emit('deleteDocument', node.data.id)"
            variant="ghost"
            size="icon-xs"
            class="hover:bg-red-100"
            title="Delete document"
            aria-label="Delete document"
          >
            <Icon name="i-lucide-trash-2" class="size-4 text-red-600" />
          </AppButton>
        </template>
      </div>
    </div>

    <!-- Recursively render children -->
    <template v-if="node.type === 'folder' && isExpanded && hasChildren">
      <TreeNode
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :level="level + 1"
        :dragged-item="draggedItem"
        :dragged-item-type="draggedItemType"
        :drag-over-item="dragOverItem"
        :editing-id="editingId"
        :saving-names="savingNames"
        :selected-ids="selectedIds"
        :selection-mode="selectionMode"
        @toggle="(id) => emit('toggle', id)"
        @start-drag="(item, type) => emit('startDrag', item, type)"
        @end-drag="emit('endDrag')"
        @drag-over="(id, e) => emit('dragOver', id, e)"
        @drag-leave="emit('dragLeave')"
        @drop="(id, e) => emit('drop', id, e)"
        @delete-folder="(id) => emit('deleteFolder', id)"
        @delete-document="(id) => emit('deleteDocument', id)"
        @create-subfolder="(id) => emit('createSubfolder', id)"
        @upload-to-folder="(id) => emit('uploadToFolder', id)"
        @view-document="(doc) => emit('viewDocument', doc)"
        @rename-folder="(id, name) => emit('renameFolder', id, name)"
        @rename-document="(id, name) => emit('renameDocument', id, name)"
        @start-edit="(id) => emit('startEdit', id)"
        @cancel-edit="emit('cancelEdit')"
        @toggle-select="(id, doc) => emit('toggleSelect', id, doc)"
        @edit-document="(doc) => emit('editDocument', doc)"
        @publish-document="(doc) => emit('publishDocument', doc)"
      />
    </template>
  </div>
</template>
