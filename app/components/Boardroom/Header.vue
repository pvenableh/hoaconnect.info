<script setup lang="ts">
/**
 * The Board Room's page header: an icon, the title, a description and the
 * controls, with spacing and no box (a page header is not a card; glass is the
 * floating layer only — docs/plan-role-first-ux.md §2.4).
 *
 * It carries the room's whole live state: who is at the table, what just
 * happened, and the one control that changes it.
 */
import type { BoardroomAttendee, BoardroomActivity } from "#core/app/composables/useBoardroomSession";

const props = withDefaults(defineProps<{
  /** False for someone who is neither an admin nor a seat: no new meeting. */
  canConvene?: boolean;
  live?: boolean;
  isHost?: boolean;
  attendees?: BoardroomAttendee[];
  lastActivity?: BoardroomActivity | null;
  busy?: boolean;
  title?: string | null;
  /** Replaces the assistant paragraph, e.g. for a meeting's room. */
  description?: string | null;
  /** The convene button's words ("Start meeting" in a meeting). */
  conveneLabel?: string | null;
  /** The room's listeners, taken as props so each can be waited for. */
  onConvene?: () => unknown;
  onLeave?: () => unknown;
  onEnd?: () => unknown;
}>(), { canConvene: true });

const saving = useSaving();

const seated = computed(() => props.attendees || []);

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

/** The last thing that happened, as a sentence rather than a payload. */
const activityLine = computed(() => {
  const a = props.lastActivity;
  if (!a) return null;
  const who = a.actorName || "Someone";
  if (a.type === "decision") {
    const verb =
      a.status === "executed"
        ? "approved"
        : a.status === "rejected"
          ? "set aside"
          : a.status === "failed"
            ? "hit a problem with"
            : "decided on";
    return `${who} ${verb} “${a.label}”`;
  }
  return `${who} ${a.label || "did something"}`;
});
</script>

<template>
  <header class="py-1">
    <div class="flex items-start gap-4 flex-wrap sm:flex-nowrap">
      <span class="t-icon-chip w-12 h-12" aria-hidden="true">
        <Icon name="i-lucide-gavel" class="w-6 h-6" />
      </span>

      <div class="min-w-[10rem] flex-1 sm:min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <h1 class="t-heading text-xl sm:text-2xl font-semibold truncate">
            {{ title || "The Board Room" }}
          </h1>
          <span
            v-if="live"
            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11px] font-medium bg-red-500/15 text-red-600 dark:text-red-400"
          >
            <span class="relative flex w-1.5 h-1.5">
              <span
                class="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 motion-safe:animate-ping"
              />
              <span class="relative inline-flex rounded-full w-1.5 h-1.5 bg-red-500" />
            </span>
            Live
          </span>
        </div>
        <p class="text-sm t-text-secondary mt-1 max-w-2xl">
          <template v-if="description">{{ description }}</template>
          <template v-else>
            The assistant reviews what your association is actually carrying, briefs the board on
            it, and proposes numbered next steps. Every step is a proposal — nothing runs until
            somebody approves it.
          </template>
        </p>

        <div v-if="live" class="flex items-center gap-2 mt-3 flex-wrap">
          <div v-if="seated.length" class="flex items-center -space-x-1.5">
            <span
              v-for="a in seated.slice(0, 5)"
              :key="a.userId"
              class="w-7 h-7 rounded-full t-bg-subtle ring-2 ring-[var(--theme-bg-primary,#fff)] flex items-center justify-center text-[10px] font-semibold t-text-secondary"
              :title="`${a.name}${a.role === 'host' ? ' · host' : ''}`"
            >{{ initials(a.name) }}</span>
          </div>
          <span class="text-xs t-text-muted">
            {{ seated.length }} at the table
          </span>
          <span v-if="activityLine" class="text-xs t-text-muted truncate">
            · {{ activityLine }}
          </span>
        </div>
      </div>

      <div :ref="saving.root" class="flex items-center gap-2 shrink-0">
        <AppButton v-if="!live && canConvene" :saving="saving.is('convene')" saving-label="Opening…" :disabled="busy" @click="saving.run('convene', () => onConvene?.())">
          <Icon name="i-lucide-users-round" class="w-4 h-4" />
          {{ conveneLabel || "Convene the board" }}
        </AppButton>
        <template v-else-if="live">
          <AppButton v-if="!isHost" variant="outline" :saving="saving.is('leave')" saving-label="Leaving…" :disabled="busy" @click="saving.run('leave', () => onLeave?.())">
            <Icon name="i-lucide-log-out" class="w-4 h-4" />
            Leave
          </AppButton>
          <AppButton v-else variant="outline" :saving="saving.is('end')" saving-label="Ending…" :disabled="busy" @click="saving.run('end', () => onEnd?.())">
            <Icon name="i-lucide-square" class="w-4 h-4" />
            End meeting
          </AppButton>
        </template>
      </div>
    </div>
  </header>
</template>
