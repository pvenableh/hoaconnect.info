<script setup lang="ts">
// "Dana is editing this too": avatars and one line beside a save button.
// Drawn only when someone else is editing the same record (plan §3.1).
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { editingLine } from "#core/shared/presence/rules";
import type { EditingOther } from "#core/app/composables/useEditingPresence";

const props = defineProps<{ others: EditingOther[]; /** "replying": a request's reply box, not an editor. */ verb?: "editing" | "replying" }>();
const files = useDirectusFiles();
const avatarUrl = (id: string) => files.getUrl(id, { width: 56, height: 56, fit: "cover" });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2);
const line = computed(() => {
  const l = editingLine(props.others.map((o) => o.name));
  return props.verb === "replying" ? l.replace(/ editing this too$/, " replying too") : l;
});
</script>

<template>
  <div v-if="others.length" class="flex items-center gap-2 text-sm t-text-muted" role="status" aria-live="polite">
    <div class="flex -space-x-2">
      <Avatar v-for="o in others.slice(0, 3)" :key="o.id" class="w-6 h-6 ring-2 ring-background">
        <AvatarImage v-if="o.avatar" :src="avatarUrl(o.avatar)" />
        <AvatarFallback class="text-[10px]">{{ initials(o.name) }}</AvatarFallback>
      </Avatar>
    </div>
    <span>{{ line }}</span>
  </div>
</template>
