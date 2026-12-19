<script setup lang="ts">
/**
 * HomeSetupChecklist — an admin's home while the community is setting up
 * (docs/plan-operate-first-ux.md §3.1, docs/spec-setup-progress.md). Each step
 * says done or not and opens the page that completes it; the home re-reads the
 * progress when you come back to it. Go live turns on once every required step
 * is done; until then the line under it names what is left. On success it
 * emits the new progress, and the home becomes the dashboard in place.
 */
import { toast } from "vue-sonner";
import { goLiveHint, type SetupProgress, type SetupStep } from "#core/shared/home/setup-progress";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  progress: SetupProgress;
  orgId: string;
  orgName?: string | null;
}>();
const emit = defineEmits<{ launched: [progress: SetupProgress] }>();

const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();

const name = computed(() => props.orgName?.trim() || "your community");
const requiredSteps = computed(() => props.progress.steps.filter((s) => s.required));
const optionalSteps = computed(() => props.progress.steps.filter((s) => !s.required));
const hint = computed(() => goLiveHint(props.progress));
// The payouts step is listed only with payments on.
const paymentsOn = computed(() => props.progress.steps.some((s) => s.key === "payouts"));
const percent = computed(() => {
  const { done, of } = props.progress.required;
  return of ? Math.round((done / of) * 100) : 100;
});

const saving = useSaving();
async function goLive() {
  if (!props.progress.canGoLive || saving.active.value) return;
  const ok = await confirm({
    title: `Go live with ${name.value}?`,
    body: "Your home becomes the dashboard and the community counts as running. Setup stays reachable afterwards.",
    confirmLabel: "Go Live",
  });
  if (!ok) return;
  await saving.run(async () => {
    try {
      const next = await $fetch<SetupProgress>("/api/org/go-live", { method: "POST", body: { orgId: props.orgId } });
      toast.success(`${name.value} is live`);
      emit("launched", next);
    } catch (e: any) {
      toast.error(failureReason(e, "Could not go live. Try again."));
    }
  });
}

const stepTestId = (s: SetupStep) => `setup-step-${s.key}`;
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6" data-testid="home-setup-checklist">
      <!-- allow-page-eyebrow: the root page while a community is set up; it names the Setup workspace -->
      <AppPageHeader
        eyebrow="Setup"
        :title="`Getting ${name} ready`"
        :description="`${progress.required.done} of ${progress.required.of} required steps done`"
      />

      <div
        class="h-1.5 overflow-hidden rounded-full t-bg-subtle"
        role="progressbar"
        aria-label="Required steps done"
        :aria-valuenow="progress.required.done"
        aria-valuemin="0"
        :aria-valuemax="progress.required.of"
      >
        <div class="h-full rounded-full bg-success transition-[width]" :style="{ width: `${percent}%` }" />
      </div>

      <section v-for="group in [{ key: 'required', label: 'Required', steps: requiredSteps }, { key: 'optional', label: 'Optional', steps: optionalSteps }]" :key="group.key" class="space-y-2">
        <h2 v-if="group.steps.length" class="t-eyebrow">{{ group.label }}</h2>
        <AppCard v-if="group.steps.length" class="overflow-hidden py-0">
          <ul class="divide-y">
            <li v-for="s in group.steps" :key="s.key">
              <NuxtLink
                :to="buildOrgPath(s.path)"
                class="flex items-center gap-3 px-4 py-3 hover:bg-muted/50"
                :data-testid="stepTestId(s)"
                :data-done="s.done ? 'true' : 'false'"
              >
                <span
                  class="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                  :class="s.done ? 'border-success bg-success text-success-foreground' : 'border-muted-foreground/40'"
                >
                  <Icon v-if="s.done" name="i-lucide-check" class="h-3.5 w-3.5" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium t-text">{{ s.label }}</span>
                  <span class="block truncate text-sm t-text-muted">{{ s.detail }}</span>
                </span>
                <span class="sr-only">{{ s.done ? "Done" : "Not done" }}</span>
                <Icon name="i-lucide-chevron-right" class="h-4 w-4 shrink-0 t-text-muted" />
              </NuxtLink>
            </li>
          </ul>
        </AppCard>
      </section>

      <!-- Getting payments ready is its own section, apart from Go live (spec-payments-onboarding §5.1). -->
      <HomePaymentsLaunch v-if="paymentsOn" :org-id="orgId" in-checklist />

      <div class="grid justify-items-center gap-2">
        <AppButton
          class="w-full sm:w-auto sm:min-w-60"
          size="lg"
          :saving="saving.is()"
          saving-label="Going live…"
          :disabled="!progress.canGoLive"
          data-testid="setup-go-live"
          @click="goLive"
        >
          Go Live with {{ name }}
        </AppButton>
        <!-- The community's Go live, not payments' (which has its own line above): say what it does. -->
        <p v-if="hint" class="text-sm t-text-muted" data-testid="setup-go-live-hint">{{ hint }}</p>
        <p v-else-if="progress.canGoLive" class="text-sm t-text-muted text-center" data-testid="setup-go-live-what">
          Your home becomes the community's dashboard. Setup stays reachable afterwards.
        </p>
      </div>
    </PageContainer>
  </div>
</template>
