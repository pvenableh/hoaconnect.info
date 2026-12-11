<script setup lang="ts">
/**
 * HomeSignForms — "Needs you" rows for forms the community asked the person to
 * sign (docs/scope-notices-and-forms.md, step 4). The list is the server's
 * (`/api/org/forms/mine`, org- and hat-aware). "Sign" opens a sheet: read the
 * document, type your name, sign (HomeSignSheet, which posts to
 * `/api/org/forms/sign`); the row leaves when it says ok. Renders nothing
 * when nothing is owed.
 */
import { isFormOverdue, type OwedForm } from "#core/shared/home/forms";

const props = defineProps<{ organizationId: string | null | undefined }>();
const emit = defineEmits<{ done: [id: string] }>();

const { data } = await useAsyncData(
  () => `home-sign-forms-${props.organizationId}`,
  async () =>
    props.organizationId
      ? await $fetch<{ forms: OwedForm[] }>("/api/org/forms/mine", { query: { orgId: props.organizationId } }).catch(() => ({ forms: [] }))
      : { forms: [] },
  { watch: [() => props.organizationId], server: false, default: () => ({ forms: [] as OwedForm[] }) }
);
const gone = ref(new Set<string>());
const rows = computed(() => (data.value?.forms ?? []).filter((f) => !gone.value.has(f.id)));

const today = new Date().toISOString().slice(0, 10);
const dueLabel = (due: string | null) =>
  due ? `${isFormOverdue({ due_date: due }, today) ? "Was due" : "Due"} ${new Date(due).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : "No due date";

const sheetOpen = ref(false);
const active = ref<OwedForm | null>(null);
const live = ref("");

// A reminder's button lands on /?sign=<id>: open that form's sheet once the list is in.
const route = useRoute();
const wanted = ref<string | null>(typeof route.query.sign === "string" ? route.query.sign : null);
watch(
  rows,
  (list) => {
    if (!wanted.value) return;
    const f = list.find((r) => r.id === wanted.value);
    if (f) {
      wanted.value = null;
      openSheet(f);
    }
  },
  { immediate: true }
);

function openSheet(f: OwedForm) {
  active.value = f;
  sheetOpen.value = true;
}

function onSigned(id: string) {
  gone.value = new Set([...gone.value, id]);
  live.value = `Signed ${active.value?.title ?? "form"}`;
  emit("done", id);
}
</script>

<template>
  <div v-if="rows.length" class="space-y-3" data-testid="home-sign-forms">
    <h2 class="t-eyebrow">Sign</h2>
    <AppCard class="overflow-hidden py-0">
      <ul class="divide-y">
        <li v-for="f in rows" :key="f.id" class="flex items-center gap-3 px-4 py-3" data-testid="home-sign-row">
          <Icon name="i-lucide-pen-line" class="h-4 w-4 shrink-0 t-text-muted" />
          <div class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium t-text">{{ f.title }}</span>
            <span class="block truncate text-sm" :class="isFormOverdue({ due_date: f.dueDate }, today) ? 'text-destructive' : 't-text-muted'">{{ dueLabel(f.dueDate) }}</span>
          </div>
          <AppButton size="sm" variant="outline" @click="openSheet(f)">Sign</AppButton>
        </li>
      </ul>
    </AppCard>
    <p class="sr-only" aria-live="polite">{{ live }}</p>

    <HomeSignSheet v-model:open="sheetOpen" :form="active" :organization-id="organizationId" @signed="onSigned" />
  </div>
</template>
