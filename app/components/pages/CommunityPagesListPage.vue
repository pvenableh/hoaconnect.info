<script setup lang="ts">
/**
 * The community's pages, for whoever edits them (docs/spec-pages.md, "Pages" ›
 * Editor; Decided 3, 4): an admin at /admin/pages, a `pages` helper at
 * /manage/pages. One component behind both; the routes decide who edits.
 *
 * Every page, drafts included, in nav order: drag to reorder (PUT /order),
 * each row with its status, who sees it, where it is offered, and who wrote it.
 * The count against the limit (12, drafts included) sits by "New page"; a
 * 13th is refused by the route (409 `page_limit`) and the sentence says so.
 */
import { toast } from "vue-sonner";
import type { PageEditItem } from "#core/app/composables/usePages";
import { PAGE_NAV_SLOT_TEXT, PAGE_STATUS_TEXT, PAGE_VISIBILITY_TEXT } from "#core/shared/pages/labels";
import { MAX_PAGE_TITLE_LENGTH } from "#core/shared/pages/records";

const route = useRoute();
const pagesApi = usePages();
const { buildOrgPath } = useOrgNavigation();
const { prompt, alert } = useConfirm();
await useSelectedOrg();

const base = computed(() => (route.path.includes("/manage/") ? "/manage/pages" : "/admin/pages"));
const editorPath = (pageSlug: string) => buildOrgPath(`${base.value}/${encodeURIComponent(pageSlug)}`);

const { data, status, error, refresh } = await useAsyncData(useScreenKey("community-pages-edit"), () => pagesApi.list(), { server: false });
const pending = computed(() => status.value === "idle" || status.value === "pending");
const edit = computed(() => data.value?.edit ?? null);
const rows = ref<PageEditItem[]>([]);
watch(
  () => edit.value?.pages,
  (next) => {
    rows.value = [...(next ?? [])];
  },
  { immediate: true }
);
const count = computed(() => edit.value?.count ?? rows.value.length);
const limit = computed(() => edit.value?.limit ?? 12);
const full = computed(() => count.value >= limit.value);
const errorText = computed(() => pageErrorOf(error.value, "The pages could not be loaded.").message);

async function reorder(next: PageEditItem[]) {
  const previous = rows.value;
  rows.value = next;
  try {
    await pagesApi.reorder(next.map((p) => p.id));
  } catch (e) {
    rows.value = previous;
    toast.error(pageErrorOf(e, "Couldn't save the order.").message);
  }
}

async function newPage() {
  let slug = "";
  let refused: ReturnType<typeof pageErrorOf> | null = null;
  await prompt({
    title: "New page",
    body: "It starts as a draft for members. Only those who edit pages see it until you publish it.",
    label: "Title",
    placeholder: "Garage renovation",
    confirmLabel: "Create",
    required: true,
    maxLength: MAX_PAGE_TITLE_LENGTH,
    save: async (title) => {
      try {
        slug = (await pagesApi.create({ title })).page.slug;
      } catch (e) {
        const err = pageErrorOf(e, "Couldn't create the page.");
        // No title fits a full community: the dialog closes and says why.
        if (err.reason !== "page_limit") throw new Error(err.message, { cause: e });
        refused = err;
      }
    },
  });
  if (slug) return void (await navigateTo(editorPath(slug)));
  const err = refused as ReturnType<typeof pageErrorOf> | null;
  if (!err) return;
  await alert({
    title: "This community has all its pages",
    body: `All ${err.count ?? count.value} of ${err.limit ?? limit.value} pages are in use, drafts included. Delete a page you no longer need to make room for a new one.`,
  });
  await refresh();
}

const updated = (p: PageEditItem) => {
  const d = p.date_updated || p.date_created;
  return d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : null;
};

useHead({ title: "Pages" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Pages" description="Your community's own pages, for members or the public, with live decisions, ideas, documents and maps.">
        <template v-if="edit" #actions>
          <span class="text-sm t-text-muted tabular-nums" data-testid="pages-count">{{ count }} of {{ limit }} pages</span>
          <AppButton :disabled="full" data-testid="pages-new" @click="newPage">
            <Icon name="lucide:plus" class="size-4 mr-1.5" />
            New page
          </AppButton>
        </template>
      </AppPageHeader>

      <p v-if="edit && full" class="text-sm t-text-muted" role="status">
        All {{ limit }} pages are in use, drafts included. Delete a page you no longer need to make room for a new one.
      </p>

      <div v-if="error" class="ios-card">
        <AppEmptyState icon="lucide:file-text" title="Pages aren't available" :description="errorText" size="sm">
          <template #actions>
            <AppButton variant="outline" @click="refresh()">Try again</AppButton>
          </template>
        </AppEmptyState>
      </div>

      <div v-else-if="pending && !rows.length" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <div v-else-if="!edit" class="ios-card">
        <AppEmptyState icon="lucide:lock" title="You don't edit pages here" description="An admin edits the community's pages, or hands the Pages area to a helper." size="sm" />
      </div>

      <div v-else-if="!rows.length" class="ios-card">
        <AppEmptyState
          icon="lucide:file-text"
          title="No pages yet"
          description="Write a page about the building for the public, or one for members around a decision, the ideas board, a document folder or a map."
          size="sm"
        >
          <template #actions>
            <AppButton @click="newPage">New page</AppButton>
          </template>
        </AppEmptyState>
      </div>

      <AppSortable
        v-else
        :model-value="rows"
        item-key="id"
        label="pages"
        :item-name="(p: PageEditItem) => p.title"
        handle=".page-row-grip"
        orientation="vertical"
        class="grid gap-2"
        data-testid="pages-list"
        @update:model-value="reorder"
      >
        <template #item="{ element }">
          <article class="ios-card flex items-center gap-3 p-3 sm:p-4" :data-page="element.slug">
            <span class="page-row-grip cursor-grab t-text-muted shrink-0" aria-hidden="true">
              <Icon name="lucide:grip-vertical" class="size-4" />
            </span>
            <span class="size-10 shrink-0 rounded-xl t-bg-subtle flex items-center justify-center" aria-hidden="true">
              <Icon :name="`lucide:${element.nav_icon || 'file-text'}`" class="size-5 t-text-muted" />
            </span>
            <NuxtLink :to="editorPath(element.slug)" class="min-w-0 flex-1 grid gap-1">
              <span class="flex items-center gap-2 min-w-0">
                <span class="type-card t-text truncate">{{ element.title }}</span>
                <AppBadge :variant="element.status === 'published' ? 'default' : 'outline'" class="shrink-0">
                  {{ PAGE_STATUS_TEXT[element.status] ?? element.status }}
                </AppBadge>
              </span>
              <span class="text-sm t-text-muted flex flex-wrap gap-x-3 gap-y-0.5">
                <span class="inline-flex items-center gap-1">
                  <Icon :name="element.visibility === 'public' ? 'lucide:globe' : 'lucide:users'" class="size-3.5" aria-hidden="true" />
                  {{ PAGE_VISIBILITY_TEXT[element.visibility] ?? element.visibility }}
                </span>
                <span class="inline-flex items-center gap-1">
                  <Icon name="lucide:navigation" class="size-3.5" aria-hidden="true" />
                  {{ PAGE_NAV_SLOT_TEXT[element.nav_slot] ?? element.nav_slot }}
                </span>
                <span class="hidden sm:inline">/p/{{ element.slug }}</span>
                <span v-if="element.author?.name" class="hidden md:inline">by {{ element.author.name }}</span>
                <span v-if="updated(element)" class="hidden md:inline">{{ updated(element) }}</span>
              </span>
            </NuxtLink>
            <AppButton size="sm" variant="outline" as-child class="shrink-0">
              <NuxtLink :to="editorPath(element.slug)">Edit</NuxtLink>
            </AppButton>
          </article>
        </template>
      </AppSortable>
    </PageContainer>
  </div>
</template>
