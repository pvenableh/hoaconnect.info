<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HoaDocumentCategory } from "#core/types/directus";

const { confirm } = useConfirm();

const { list, create, update, remove } = useDirectusItems("hoa_document_categories");

// Get org context
const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);

// UI state
const showDialog = ref(false);
const isEditing = ref(false);
const saving = useSaving();
// Delete and the suggested categories act on the list itself.
const listSaving = useSaving();
const editingCategory = ref<HoaDocumentCategory | null>(null);

// Form state
const formData = ref({
  name: "",
  description: "",
  icon: "",
  sort_by_date: false,
});

// Available icons for selection
const availableIcons = [
  { name: "heroicons:scale", label: "Scale (Bylaws)" },
  { name: "heroicons:currency-dollar", label: "Dollar (Financial)" },
  { name: "heroicons:user-group", label: "Group (Minutes)" },
  { name: "heroicons:clipboard-document-list", label: "Clipboard (Agendas)" },
  { name: "heroicons:bell", label: "Bell (Notices)" },
  { name: "heroicons:folder", label: "Folder" },
  { name: "heroicons:document-text", label: "Document" },
  { name: "heroicons:calendar", label: "Calendar" },
  { name: "heroicons:megaphone", label: "Megaphone" },
  { name: "heroicons:home", label: "Home" },
  { name: "heroicons:wrench-screwdriver", label: "Maintenance" },
  { name: "heroicons:shield-check", label: "Security" },
];

// Fetch categories
const { data: categories, refresh } = await useAsyncData(
  `admin-doc-categories-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];

    const result = await list({
      fields: ["id", "name", "slug", "description", "icon", "sort_by_date", "sort", "status"],
      filter: {
        organization: { _eq: orgId.value },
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

// Generate slug from name
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Open dialog for new category
function openNewDialog() {
  isEditing.value = false;
  editingCategory.value = null;
  formData.value = {
    name: "",
    description: "",
    icon: "heroicons:folder",
    sort_by_date: false,
  };
  showDialog.value = true;
}

// Open dialog for editing category
function openEditDialog(category: HoaDocumentCategory) {
  isEditing.value = true;
  editingCategory.value = category;
  formData.value = {
    name: category.name || "",
    description: category.description || "",
    icon: category.icon || "heroicons:folder",
    sort_by_date: category.sort_by_date || false,
  };
  showDialog.value = true;
}

// Save category
async function saveCategory() {
  if (!formData.value.name.trim()) {
    toast.error("Category name is required");
    return;
  }

  await saving.run(async () => {
    try {
      if (isEditing.value && editingCategory.value) {
        // Update existing
        await update(editingCategory.value.id, {
          name: formData.value.name.trim(),
          slug: generateSlug(formData.value.name),
          description: formData.value.description.trim() || null,
          icon: formData.value.icon || null,
          sort_by_date: formData.value.sort_by_date,
        });
        toast.success("Category updated");
      } else {
        // Create new
        await create({
          name: formData.value.name.trim(),
          slug: generateSlug(formData.value.name),
          description: formData.value.description.trim() || null,
          icon: formData.value.icon || null,
          sort_by_date: formData.value.sort_by_date,
          organization: orgId.value,
          status: "published",
        });
        toast.success("Category created");
      }

      await refresh();
      showDialog.value = false;
    } catch (error) {
      console.error("Failed to save category:", error);
      toast.error("Failed to save category");
    }
  });
}

// Delete category
async function deleteCategory(category: HoaDocumentCategory) {
  if (
    !(await confirm({
      title: `Delete "${category.name}"?`,
      body: "Documents in this category will become uncategorized.",
      confirmLabel: "Delete",
      destructive: true,
    }))
  ) {
    return;
  }

  await listSaving.run(category.id, async () => {
    try {
      await remove(category.id);
      toast.success("Category deleted");
      await refresh();
    } catch (error) {
      console.error("Failed to delete category:", error);
      toast.error("Failed to delete category");
    }
  });
}

// Predefined category templates
const predefinedCategories = [
  {
    name: "Bylaws & Governance",
    slug: "bylaws",
    description: "HOA bylaws, rules, regulations, and governing documents",
    icon: "heroicons:scale",
    sort_by_date: false,
  },
  {
    name: "Financial Documents",
    slug: "financials",
    description: "Budgets, financial reports, and statements",
    icon: "heroicons:currency-dollar",
    sort_by_date: true,
  },
  {
    name: "Meeting Minutes",
    slug: "minutes",
    description: "Board meeting and annual meeting minutes",
    icon: "heroicons:user-group",
    sort_by_date: true,
  },
  {
    name: "Meeting Agendas",
    slug: "agendas",
    description: "Upcoming meeting agendas and schedules",
    icon: "heroicons:clipboard-document-list",
    sort_by_date: true,
  },
  {
    name: "Community Notices",
    slug: "notices",
    description: "Announcements, newsletters, and community updates",
    icon: "heroicons:bell",
    sort_by_date: true,
  },
];

// Check which predefined categories already exist
const existingCategorySlugs = computed(() => {
  if (!categories.value) return new Set<string>();
  return new Set(categories.value.map(c => c.slug).filter(Boolean));
});

// Get available predefined categories (not yet created)
const availablePredefinedCategories = computed(() => {
  return predefinedCategories.filter(pc => !existingCategorySlugs.value.has(pc.slug));
});

// Create a single predefined category
async function createPredefinedCategory(template: typeof predefinedCategories[0]) {
  await listSaving.run(template.slug, async () => {
    try {
      await create({
        name: template.name,
        slug: template.slug,
        description: template.description,
        icon: template.icon,
        sort_by_date: template.sort_by_date,
        organization: orgId.value,
        status: "published",
      });
      toast.success(`Created "${template.name}" category`);
      await refresh();
    } catch (error) {
      console.error("Failed to create category:", error);
      toast.error("Failed to create category");
    }
  });
}

// Create all predefined categories at once
async function createAllPredefinedCategories() {
  if (availablePredefinedCategories.value.length === 0) {
    toast.info("All predefined categories already exist");
    return;
  }

  await listSaving.run("all", async () => {
    try {
      for (const template of availablePredefinedCategories.value) {
        await create({
          name: template.name,
          slug: template.slug,
          description: template.description,
          icon: template.icon,
          sort_by_date: template.sort_by_date,
          organization: orgId.value,
          status: "published",
        });
      }
      toast.success(`Created ${availablePredefinedCategories.value.length} categories`);
      await refresh();
    } catch (error) {
      console.error("Failed to create categories:", error);
      // Those already made leave the list, so Add All never makes them twice.
      await refresh();
      toast.error("Failed to create categories");
    }
  });
}
</script>

<template>
  <div :ref="listSaving.root" class="space-y-6">
    <section class="space-y-2">
      <div class="flex items-center justify-between gap-3 px-1">
        <div class="min-w-0">
          <h2 class="type-section">Document Categories</h2>
          <p class="type-meta">Organize your documents into categories</p>
        </div>
        <AppButton @click="openNewDialog" size="sm" class="shrink-0">
          <Icon name="heroicons:plus" class="h-4 w-4 mr-2" />
          Add Category
        </AppButton>
      </div>

      <AppGroupedList
        :empty="!categories || categories.length === 0"
        empty-icon="heroicons:folder"
        empty-title="No categories yet"
        empty-description="Create one to organize your documents."
      >
        <div v-for="category in categories" :key="category.id" class="flex items-center gap-3 px-4 py-3">
          <div class="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
            <Icon :name="category.icon || 'heroicons:folder'" class="h-5 w-5 text-primary" />
          </div>

          <div class="flex-1 min-w-0">
            <h3 class="type-card truncate">{{ category.name }}</h3>
            <p v-if="category.description" class="type-meta truncate">
              {{ category.description }}
            </p>
            <div class="flex items-center gap-2 mt-1">
              <span
                v-if="category.sort_by_date"
                class="inline-flex items-center gap-1 text-xs t-text-muted"
              >
                <Icon name="heroicons:calendar" class="h-3 w-3" />
                Sorted by date
              </span>
              <span
                v-if="category.status === 'draft'"
                class="inline-flex items-center gap-1 text-xs text-amber-600"
              >
                <Icon name="heroicons:pencil" class="h-3 w-3" />
                Draft
              </span>
            </div>
          </div>

          <div class="flex items-center gap-1">
            <AppButton variant="ghost" size="sm" aria-label="Edit category" @click="openEditDialog(category)">
              <Icon name="heroicons:pencil" class="h-4 w-4" />
            </AppButton>
            <AppButton variant="ghost" size="sm" aria-label="Delete category" @click="deleteCategory(category)">
              <Icon name="heroicons:trash" class="h-4 w-4 text-red-500" />
            </AppButton>
          </div>
        </div>
      </AppGroupedList>
    </section>

    <!-- Quick Setup Section -->
    <section v-if="availablePredefinedCategories.length > 0" class="space-y-2">
      <div class="flex items-center justify-between gap-3 px-1">
        <div class="min-w-0">
          <h2 class="type-section">Quick Setup</h2>
          <p class="type-meta">Add common HOA document categories</p>
        </div>
        <AppButton
          variant="outline"
          size="sm"
          class="shrink-0"
          @click="createAllPredefinedCategories"
          :saving="listSaving.is('all')"
          saving-label="Creating…"
        >
          <Icon name="heroicons:sparkles" class="h-4 w-4 mr-2" />
          Add All
        </AppButton>
      </div>

      <AppGroupedList>
        <!-- allow-raw-button: a grouped-list row -->
        <button
          v-for="template in availablePredefinedCategories"
          :key="template.slug"
          @click="createPredefinedCategory(template)"
          :disabled="listSaving.active.value"
          class="flex w-full min-h-[44px] items-center gap-3 px-4 py-3 text-left transition-colors hover:t-bg-subtle disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div class="w-8 h-8 rounded-lg t-bg-subtle flex items-center justify-center flex-shrink-0">
            <Icon :name="template.icon" class="h-4 w-4 t-text-secondary" />
          </div>
          <div class="min-w-0">
            <p class="type-card truncate">{{ template.name }}</p>
            <p class="type-meta truncate">{{ template.description }}</p>
          </div>
          <Icon name="heroicons:plus" class="h-4 w-4 t-text-muted ml-auto flex-shrink-0" />
        </button>
      </AppGroupedList>
    </section>
  </div>

  <!-- Add/Edit Dialog -->
  <AppBottomSheet
    v-model:open="showDialog"
    :title="isEditing ? 'Edit Category' : 'New Category'"
    :description="isEditing ? 'Update the category details.' : 'Create a new document category.'"
    size="sm"
  >
      <form id="category-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="saveCategory">
        <!-- Name -->
        <div class="grid gap-2">
          <Label for="cat-name">Name</Label>
          <AppInput
            id="cat-name"
            v-model="formData.name"
            placeholder="e.g., Meeting Minutes"
          />
        </div>

        <!-- Description -->
        <div class="grid gap-2">
          <Label for="cat-desc">Description (optional)</Label>
          <AppTextarea
            id="cat-desc"
            v-model="formData.description"
            placeholder="Brief description of this category"
            rows="2"
          />
        </div>

        <!-- Icon -->
        <div class="grid gap-2">
          <Label>Icon</Label>
          <div class="flex flex-wrap gap-2">
            <!-- allow-shape: an icon picker tile -->
            <!-- allow-raw-button: an icon picker tile -->
            <button
              v-for="icon in availableIcons"
              :key="icon.name"
              type="button"
              @click="formData.icon = icon.name"
              :class="[
                'w-10 h-10 rounded-lg border-2 flex items-center justify-center transition-colors',
                formData.icon === icon.name
                  ? 'border-primary bg-primary/10'
                  : 't-border hover:t-border-accent'
              ]"
              :title="icon.label"
            >
              <Icon :name="icon.name" class="h-5 w-5" />
            </button>
          </div>
        </div>

        <!-- Sort by date toggle -->
        <div class="flex items-center gap-3">
          <AppSwitch
            id="sort-by-date"
            :checked="formData.sort_by_date"
            @update:checked="formData.sort_by_date = $event"
          />
          <Label for="sort-by-date" class="cursor-pointer">
            Sort documents by date
            <span class="block text-sm font-normal t-text-muted">
              Enable for categories like meeting minutes or agendas
            </span>
          </Label>
        </div>
      </form>

      <template #footer>
        <AppButton type="button" variant="outline" @click="showDialog = false">
          Cancel
        </AppButton>
        <AppButton type="submit" form="category-form" :saving="saving.is()">
          {{ isEditing ? 'Update' : 'Create' }}
        </AppButton>
      </template>
  </AppBottomSheet>
</template>
