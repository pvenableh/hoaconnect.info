<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  requestTypeList,
  getWorkflow,
  type RequestType,
} from "#core/app/config/requestWorkflows";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    organizationId: string | null;
    /** restrict the type picker (members can't file violations) */
    allowedTypes?: RequestType[];
    /**
     * Filed by staff (the admin Requests page). A resident's form leaves out what
     * the HOA sets: the due date and fields marked `staffOnly` (when work is booked).
     */
    staff?: boolean;
  }>(),
  { allowedTypes: () => ["maintenance", "arc", "complaint", "question", "task", "violation"], staff: false }
);

const emit = defineEmits<{ (e: "created", id: string): void; (e: "cancel"): void }>();

const { createRequest } = useRequests();

const types = computed(() =>
  requestTypeList.filter((t) => props.allowedTypes.includes(t.type))
);

const form = ref({
  type: (types.value[0]?.type || "maintenance") as RequestType,
  title: "",
  description: "",
  priority: "normal",
  category: "",
  due_date: "",
});

const attachments = ref<string[]>([]);
const metadata = ref<Record<string, any>>({});
const saving = useSaving();

const workflow = computed(() => getWorkflow(form.value.type));
// Nobody fills internal fields here; a resident doesn't fill staff-only ones either.
const visibleFields = computed(() =>
  workflow.value.metadata.filter((f) => !f.internal && (props.staff || !f.staffOnly)),
);

watch(
  () => form.value.type,
  () => {
    metadata.value = {};
  }
);

const canSubmit = computed(() => form.value.title.trim().length > 0);

const submit = async () => {
  if (!canSubmit.value) return;
  await saving.run(async () => {
    try {
      const created = await createRequest({
        type: form.value.type,
        title: form.value.title.trim(),
        description: form.value.description,
        priority: form.value.priority,
        category: form.value.category || undefined,
        due_date: (props.staff && form.value.due_date) || null,
        attachments: attachments.value,
        metadata: metadata.value,
      });
      const id = (created as any)?.id;
      if (id) emit("created", id);
    } catch (e) {
      console.error("Failed to create request:", e);
      toast.error(failureReason(e, "The request couldn't be sent. Try again."));
    }
  });
};
</script>

<template>
  <!-- A form so the sheet's ⌘↩ and Enter in a field submit it. novalidate: canSubmit
       is the check, and a currency field is a number input (step 1). -->
  <form :ref="saving.root" class="space-y-5" novalidate @submit.prevent="submit">
    <!-- Type picker -->
    <div>
      <label class="block text-sm font-medium t-text-secondary mb-2">Type</label>
      <div class="flex flex-wrap gap-2">
        <!-- allow-raw-button: a single-choice type picker, not an action -->
        <button
          v-for="t in types"
          :key="t.type"
          type="button"
          @click="form.type = t.type"
          class="filter-pill text-sm"
          :class="{ 'filter-pill--active': form.type === t.type }"
        >
          <Icon :name="t.icon" class="w-4 h-4" />
          {{ t.label }}
        </button>
      </div>
    </div>

    <!-- Title -->
    <div>
      <label class="block text-sm font-medium t-text-secondary mb-1.5">Title</label>
      <AppInput v-model="form.title" placeholder="Brief summary" />
    </div>

    <!-- Description -->
    <div>
      <label class="block text-sm font-medium t-text-secondary mb-1.5">Description</label>
      <ChannelsChannelEditor
        v-model="form.description"
        v-model:attachments="attachments"
        :organization-id="organizationId"
        :show-toolbar="true"
        allow-file-attachments
        placeholder="Describe the request, add photos or documents…"
      />
      <div v-if="attachments.length" class="flex flex-wrap gap-1.5 mt-2">
        <span
          v-for="id in attachments"
          :key="id"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md t-bg-subtle text-xs t-text-secondary"
        >
          <Icon name="lucide:paperclip" class="w-3 h-3" /> Attachment
        </span>
      </div>
    </div>

    <!-- Priority + due date (staff). A resident gets priority alone, full width. -->
    <div class="grid gap-4" :class="staff ? 'grid-cols-2' : 'grid-cols-1'">
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Priority</label>
        <select
          v-model="form.priority"
          class="w-full px-3 py-2 border rounded-md bg-background text-sm"
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </select>
      </div>
      <div v-if="staff">
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Due date</label>
        <DateInput v-model="form.due_date" />
      </div>
    </div>

    <!-- Type-specific metadata fields -->
    <div v-if="visibleFields.length" class="grid gap-4" :class="visibleFields.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
      <div v-for="field in visibleFields" :key="field.key" class="min-w-0">
        <label class="block text-sm font-medium t-text-secondary mb-1.5">{{ field.label }}</label>
        <textarea
          v-if="field.type === 'textarea'"
          v-model="metadata[field.key]"
          rows="2"
          class="w-full px-3 py-2 border rounded-md bg-background text-sm resize-none"
        />
        <!-- DateInput, as Due date above: a bare type="date" input keeps iOS's
             intrinsic width and ran past the sheet's right edge. -->
        <DateInput v-else-if="field.type === 'date'" v-model="metadata[field.key]" />
        <AppInput
          v-else
          v-model="metadata[field.key]"
          :type="field.type === 'number' || field.type === 'currency' ? 'number' : 'text'"
        />
      </div>
    </div>

    <!-- Actions -->
    <div class="flex justify-end gap-2 pt-2">
      <AppButton type="button" variant="ghost" @click="emit('cancel')">Cancel</AppButton>
      <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="!canSubmit">
        Submit request
      </AppButton>
    </div>
  </form>
</template>
