<!-- Use This Setup for Another Community (docs/spec-payment-options.md §7). -->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";

const props = defineProps<{ orgId: string }>();
const saving = useSaving();

interface Answer {
  lines: Array<{ label: string; before: string; after: string }>;
  left: string[];
  applied: boolean;
}

const open = ref(false);
const target = ref("");
const answer = ref<Answer | null>(null);

const { data: others } = await useAsyncData(
  () => `copy-targets-${props.orgId}`,
  () =>
    $fetch<{ communities: Array<{ id: string; name: string; admin: boolean }> }>("/api/user/communities-money").then(
      (r) => r.communities.filter((c) => c.admin && c.id !== props.orgId),
      () => [],
    ),
  { server: false, watch: [() => props.orgId], default: () => [] },
);

async function send(apply: boolean) {
  await saving.run(async () => {
    try {
      answer.value = await $fetch<Answer>("/api/org/money/ways-to-pay/copy", { method: "POST", body: { fromOrgId: props.orgId, toOrgId: target.value, apply } });
      if (apply) toast.success("Copied");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't copy the setup"));
    }
  });
}

function pick(id: string) {
  target.value = id;
  answer.value = null;
  void send(false);
}
</script>

<template>
  <div v-if="others.length">
    <AppButton type="button" variant="outline" size="sm" @click="(open = true), (target = ''), (answer = null)">Use This Setup for Another Community</AppButton>
    <AppBottomSheet v-model:open="open" title="Use This Setup Elsewhere" description="Bank accounts, Zelle details and QuickBooks are never copied." size="md">
      <div class="space-y-4" data-testid="copy-setup">
        <fieldset class="space-y-2">
          <legend class="font-medium">Community</legend>
          <label v-for="c in others" :key="c.id" class="flex items-center gap-3 text-sm">
            <input type="radio" name="copy-to" :value="c.id" :checked="target === c.id" @change="pick(c.id)" />{{ c.name }}
          </label>
        </fieldset>
        <template v-if="answer">
          <dl class="space-y-2 text-sm">
            <div v-for="l in answer.lines" :key="l.label">
              <dt class="type-meta">{{ l.label }}</dt>
              <dd>{{ l.before === l.after ? l.after : `${l.before} → ${l.after}` }}</dd>
            </div>
          </dl>
          <div v-if="answer.left.length" class="text-sm">
            <p class="font-medium">Left to fill in there</p>
            <ul class="list-disc pl-5"><li v-for="x in answer.left" :key="x">{{ x }}</li></ul>
          </div>
          <AppButton v-if="!answer.applied" type="button" :saving="saving.active.value" saving-label="Copying…" @click="send(true)">Use This Setup</AppButton>
        </template>
      </div>
    </AppBottomSheet>
  </div>
</template>
