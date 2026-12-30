<script setup lang="ts">
// The New email sheet: four ways to start. Blank and AI go straight to the
// composer; a saved template and an earlier email ask which one first. An
// earlier email is copied (POST /api/email/:id/duplicate) into a fresh draft
// and opened: nothing is sent and the original is untouched.
import { toast } from "vue-sonner";
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { HoaEmail, HoaEmailTemplate } from "#core/types/directus";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string | null | undefined }>();
const open = defineModel<boolean>("open", { default: false });

const { navigateToOrg } = useOrgNavigation();
const comms = useCommsBase();
const emailSystem = useEmailSystem();
const { can, load } = useAiAccess();

type Step = "start" | "template" | "email";
const step = ref<Step>("start");
const aiOn = computed(() => can("draft"));

watch(open, async (isOpen) => {
  if (isOpen) {
    await load();
    return;
  }
  step.value = "start";
  search.value = "";
});

const go = (query = "") => {
  open.value = false;
  return navigateToOrg(comms.path(`/compose${query}`));
};

// ---- From a template ----
const templates = ref<HoaEmailTemplate[]>([]);
const loadingTemplates = ref(false);
async function pickTemplateStep() {
  step.value = "template";
  if (!props.orgId) return;
  loadingTemplates.value = true;
  try {
    ({ templates: templates.value } = await $fetch<{ templates: HoaEmailTemplate[] }>("/api/org/communications/templates", {
      query: { orgId: props.orgId },
    }));
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't load templates"));
  } finally {
    loadingTemplates.value = false;
  }
}

// ---- From an earlier email ----
const search = ref("");
const earlier = ref<HoaEmail[]>([]);
const loadingEarlier = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
async function loadEarlier() {
  if (!props.orgId) return;
  loadingEarlier.value = true;
  try {
    const res = await emailSystem.listEmails(props.orgId, { search: search.value, limit: 8 });
    earlier.value = res.emails as HoaEmail[];
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't load emails"));
  } finally {
    loadingEarlier.value = false;
  }
}
const pickEarlierStep = () => {
  step.value = "email";
  void loadEarlier();
};
watch(search, () => {
  if (step.value !== "email") return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadEarlier, 250);
});
onBeforeUnmount(() => clearTimeout(searchTimer));

const copying = useSaving();
const copyAndOpen = async (row: HoaEmail) => {
  await copying.run(async () => {
    try {
      const { draftId } = await emailSystem.duplicateEmail(row.id);
      await go(`?id=${encodeURIComponent(draftId)}`);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't copy the email"));
    }
  });
};

const title = computed(() => ({ start: "New email", template: "From a template", email: "From an earlier email" })[step.value]);

const starts = computed(() => [
  { key: "blank", icon: "lucide:file-plus", label: "Blank email", note: "Start with an empty page", run: () => go() },
  { key: "template", icon: "lucide:layout-template", label: "From a template", note: "A design your team saved", run: pickTemplateStep },
  {
    key: "email",
    icon: "lucide:copy",
    label: "From an earlier email",
    note: "Copy one you already wrote, as a new draft",
    run: pickEarlierStep,
  },
  ...(aiOn.value
    ? [
        {
          key: "ai",
          icon: "lucide:sparkles",
          label: "Write it with AI",
          note: "Describe it and the builder lays it out",
          run: () => go("?start=ai"),
        },
      ]
    : []),
]);
</script>

<template>
  <Sheet v-model:open="open">
    <AppSheetContent class="w-full overflow-y-auto sm:max-w-md" data-testid="new-email-sheet">
      <SheetHeader class="p-0">
        <SheetTitle>{{ title }}</SheetTitle>
        <SheetDescription v-if="step === 'start'">Pick how you want to start.</SheetDescription>
        <SheetDescription v-else class="sr-only">Pick one to continue.</SheetDescription>
      </SheetHeader>

      <div class="mt-4 space-y-2">
        <template v-if="step === 'start'">
          <!-- allow-raw-button: a start option row in a list -->
          <!-- allow-shape: a full-width list row -->
          <button
            v-for="s in starts"
            :key="s.key"
            type="button"
            class="ios-press flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:t-bg-subtle"
            :data-testid="`new-email-${s.key}`"
            @click="s.run()"
          >
            <Icon :name="s.icon" class="size-5 shrink-0" />
            <span class="min-w-0 flex-1">
              <span class="type-card block">{{ s.label }}</span>
              <span class="type-meta block">{{ s.note }}</span>
            </span>
            <Icon name="lucide:chevron-right" class="size-4 t-text-muted" />
          </button>
        </template>

        <template v-else>
          <AppButton variant="ghost" size="sm" @click="step = 'start'">
            <Icon name="lucide:arrow-left" class="size-4" />
            Back
          </AppButton>

          <template v-if="step === 'template'">
            <WidgetRowSkeleton v-if="loadingTemplates" :rows="4" :avatar="false" />
            <AppEmptyState
              v-else-if="!templates.length"
              compact
              icon="lucide:layout-template"
              title="No templates yet"
              description="Build an email, then choose “Save as template”."
            />
            <!-- allow-raw-button: a template row in a list -->
            <!-- allow-shape: a full-width list row -->
            <button
              v-for="tpl in templates"
              v-else
              :key="tpl.id"
              type="button"
              class="ios-press block min-h-[44px] w-full rounded-xl px-3 py-3 text-left hover:t-bg-subtle"
              data-testid="new-email-template-row"
              @click="go(`?template=${encodeURIComponent(tpl.id)}`)"
            >
              <span class="type-card block truncate">{{ tpl.name }}</span>
              <span v-if="tpl.subject" class="type-meta block truncate">{{ tpl.subject }}</span>
            </button>
          </template>

          <template v-else>
            <AppInput v-model="search" type="search" placeholder="Search by subject" aria-label="Search earlier emails" />
            <WidgetRowSkeleton v-if="loadingEarlier && !earlier.length" :rows="4" :avatar="false" />
            <AppEmptyState v-else-if="!earlier.length" compact icon="lucide:search" title="No emails match" />
            <!-- allow-raw-button: an earlier-email row in a list -->
            <!-- allow-shape: a full-width list row -->
            <button
              v-for="row in earlier"
              v-else
              :key="row.id"
              type="button"
              class="ios-press block min-h-[44px] w-full rounded-xl px-3 py-3 text-left hover:t-bg-subtle"
              :disabled="copying.is()"
              data-testid="new-email-earlier-row"
              @click="copyAndOpen(row)"
            >
              <span class="type-card block truncate">{{ row.subject || "(No subject)" }}</span>
              <span class="type-meta block capitalize">{{ row.status }} · {{ row.email_type || "basic" }}</span>
            </button>
          </template>
        </template>
      </div>
    </AppSheetContent>
  </Sheet>
</template>
