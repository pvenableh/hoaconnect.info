<!--
  MeetingAudienceDefault — Setup › Features, under Meetings
  (docs/spec-meeting-audience.md, "The community's default").

  Who a NEW board meeting starts open to. Choosing saves at once and changes no
  existing meeting; when some differ, a line says how many and offers to change
  them, behind a confirmation that names the count. Each meeting can still be
  given its own audience in its editor.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { MEETING_AUDIENCE_DEFAULTS, type MeetingAudienceDefault } from "#core/shared/meetings/default-audience";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string }>();
const emit = defineEmits<{ changed: [modules: Record<string, unknown>] }>();

interface View {
  audience: MeetingAudienceDefault;
  total: number;
  wouldChange: number;
}
const { confirm } = useConfirm();
const view = ref<View | null>(null);
const failed = ref(false);
const saving = useSaving();
const base = "/api/org/meetings/audience-default";
const items = MEETING_AUDIENCE_DEFAULTS.map((d) => ({ value: d.value, label: d.label }));
const chosen = computed(() => MEETING_AUDIENCE_DEFAULTS.find((d) => d.value === view.value?.audience));
const meetingsWord = (n: number) => `${n} existing board meeting${n === 1 ? "" : "s"}`;

async function load() {
  failed.value = false;
  try {
    view.value = await $fetch<View>(base, { query: { orgId: props.orgId } });
  } catch {
    failed.value = true;
  }
}
onMounted(load);
watch(() => props.orgId, load);

async function choose(audience: string) {
  if (audience === view.value?.audience) return;
  await saving.run(
    "choose",
    async () => {
      try {
        const { modules, ...next } = await $fetch<View & { modules: Record<string, unknown> }>(base, { method: "PATCH", body: { orgId: props.orgId, audience } });
        view.value = next;
        emit("changed", modules);
        toast.success("Saved for new board meetings");
      } catch (e: any) {
        toast.error(failureReason(e, "Could not save that choice"));
      }
    },
    { choice: audience }
  );
}

async function applyToExisting() {
  const v = view.value;
  if (!v?.wouldChange || saving.active.value) return;
  const opening = v.audience === "all";
  const ok = await confirm({
    title: `Change ${meetingsWord(v.wouldChange)} to ${chosen.value?.label}?`,
    body: opening
      ? "Tenants will see each published one, with its agenda, minutes, recording and files. No one is notified."
      : "Tenants will no longer see them, or their agendas, minutes, recordings and files. Meetings set to tenants or to the board alone stay as they are.",
    confirmLabel: `Change ${v.wouldChange}`,
  });
  if (!ok) return;
  await saving.run("apply", async () => {
    try {
      const r = await $fetch<{ changed: number }>(`${base}/apply`, { method: "POST", body: { orgId: props.orgId, audience: v.audience, count: v.wouldChange } });
      toast.success(`${r.changed} meeting${r.changed === 1 ? "" : "s"} changed`);
    } catch (e: any) {
      toast.error(failureReason(e, "Could not change the meetings"));
    }
    await load();
  });
}
</script>

<template>
  <div :ref="saving.root" class="space-y-2" data-testid="meeting-audience-default">
    <p class="text-sm font-medium t-text">Who sees new board meetings</p>
    <p v-if="failed" class="text-sm t-text-muted">
      Couldn't load this setting. <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try again</AppButton>
    </p>
    <template v-else-if="view">
      <AppSegmentedControl :model-value="saving.choice('choose', view.audience)" :items="items" size="sm" label="Who sees new board meetings" @update:model-value="choose" />
      <p class="text-sm text-muted-foreground">{{ chosen?.blurb }} You can choose differently for any one meeting.</p>
      <p v-if="view.wouldChange" class="text-sm t-text" data-testid="meeting-audience-differ">
        {{ meetingsWord(view.wouldChange) }} {{ view.wouldChange === 1 ? "is" : "are" }} {{ view.audience === "all" ? "owners only" : "open to everyone" }}.
        <AppButton variant="link" size="sm" class="h-auto p-0" :saving="saving.is('apply')" data-testid="meeting-audience-apply" @click="applyToExisting">
          Change {{ view.wouldChange === 1 ? "it" : "them" }} to {{ chosen?.label }}
        </AppButton>
      </p>
    </template>
  </div>
</template>
