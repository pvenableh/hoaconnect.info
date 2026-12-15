<script setup lang="ts">
/**
 * Past imports of homes and owners (spec-payments-onboarding §2.8): the file,
 * when, who, what it made, with Download, Undo This Import and, for one that
 * stopped part way, Finish.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ organizationId: string }>();
const emit = defineEmits<{ changed: [] }>();

interface PastImport {
  id: string;
  fileName: string;
  hasFile: boolean;
  when: string | null;
  who: string | null;
  homes: number;
  owners: number;
  state: "imported" | "undone" | "unfinished";
}

const { data, refresh } = useAsyncData(
  () => `home-imports-${props.organizationId}`,
  () => $fetch<{ imports: PastImport[] }>("/api/org/setup/imports", { query: { orgId: props.organizationId } }),
  { server: false, watch: [() => props.organizationId] },
);
const imports = computed(() => data.value?.imports ?? []);
defineExpose({ refresh, count: computed(() => imports.value.length) });

const { confirm } = useConfirm();
const saving = useSaving();

const STATUS = {
  imported: { tone: "good" as const, label: "Imported" },
  undone: { tone: "neutral" as const, label: "Undone" },
  unfinished: { tone: "warn" as const, label: "Stopped part way" },
};
const meta = (i: PastImport) =>
  [
    i.when ? new Date(i.when).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null,
    i.who,
    i.state === "unfinished" ? null : `${i.homes} home${i.homes === 1 ? "" : "s"}, ${i.owners} owner${i.owners === 1 ? "" : "s"}`,
  ].filter(Boolean).join(" · ");
const fileUrl = (i: PastImport) => `/api/org/setup/imports/${i.id}/file?orgId=${props.organizationId}`;

const act = (i: PastImport, what: "undo" | "finish") =>
  saving.run(
    i.id,
    async () => {
      try {
        await $fetch(`/api/org/setup/imports/${i.id}/${what}`, { method: "POST", body: { orgId: props.organizationId } });
        toast.success(what === "undo" ? "Import undone" : "Import finished. Nobody was invited.");
      } catch (e: any) {
        toast.error(failureReason(e, what === "undo" ? "Couldn't undo the import" : "Couldn't finish the import"));
      }
      await refresh();
      emit("changed");
    },
    { button: what },
  );

async function undo(i: PastImport) {
  const ok = await confirm({
    title: "Undo this import?",
    body: "The homes, owners and links it made are deleted. Changes it made to homes that were already there stay.",
    confirmLabel: "Undo This Import",
    destructive: true,
  });
  if (ok) await act(i, "undo");
}
</script>

<template>
  <div :ref="saving.root" data-testid="home-import-history">
    <!-- allow-bare-empty: a one-line note under the Past imports heading, the import button sits above it -->
    <p v-if="!imports.length" class="type-meta">No imports yet.</p>
    <ul v-else class="divide-y t-border">
      <li v-for="i in imports" :key="i.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
        <div class="min-w-0 flex-1">
          <p class="text-sm t-text break-words">{{ i.fileName }}</p>
          <p class="type-meta">{{ meta(i) }}</p>
        </div>
        <AppStatusDot v-bind="STATUS[i.state]" />
        <a v-if="i.hasFile" :href="fileUrl(i)" class="type-meta underline" download>Download</a>
        <AppButton v-if="i.state === 'unfinished'" type="button" size="sm" variant="outline" :saving="saving.is(i.id, 'finish')" saving-label="Finishing…" @click="act(i, 'finish')">Finish</AppButton>
        <AppButton v-if="i.state !== 'undone'" type="button" size="sm" variant="ghost" :saving="saving.is(i.id, 'undo')" saving-label="Undoing…" @click="undo(i)">Undo This Import</AppButton>
      </li>
    </ul>
  </div>
</template>
