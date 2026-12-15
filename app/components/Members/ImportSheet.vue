<script setup lang="ts">
/**
 * Invite many members at once (docs/plan-operate-first-ux.md Session 4).
 *
 * Paste rows or choose a CSV (name, email, unit, owner or tenant), then a
 * preview with each row's error, then one request. Each person gets the same
 * invitation the single invite sends. The result says how many were invited
 * and lists what was skipped and why — the server's answer, which checks the
 * rows again against the community as it is now.
 */
import { toast } from "vue-sonner";
import { membersFromRows, blockedEmails, type BulkMemberRow } from "#core/shared/members/bulk-members";
import { countRows } from "#core/shared/units/bulk-units";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  open: boolean;
  organizationId: string;
  units: { id: string; unit_number: string | null }[];
  members: { id?: string; email?: string | null; status?: unknown; user?: unknown; first_name?: string | null; last_name?: string | null }[];
  /** Emails holding an outstanding invitation. */
  pendingEmails: (string | null | undefined)[];
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; created: [count: number] }>();

const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

type Step = "input" | "preview" | "done";
const step = ref<Step>("input");
const text = ref("");
const fileName = ref("");
const fileInput = ref<HTMLInputElement | null>(null);
const saving = useSaving();
const result = ref<{ created: number; skipped: { line: number; label: string; error: string }[] } | null>(null);

const blocked = computed(() => blockedEmails(props.members as any[], props.pendingEmails));
const rows = computed<BulkMemberRow[]>(() => membersFromRows(text.value, { units: props.units, blocked: blocked.value }));
const counts = computed(() => countRows(rows.value));

watch(
  () => props.open,
  (v) => {
    if (!v) return;
    step.value = "input";
    result.value = null;
  }
);

const onFile = async (e: Event) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  fileName.value = file.name;
  text.value = await file.text();
  (e.target as HTMLInputElement).value = "";
};

const label = (r: { firstName?: string; lastName?: string; name?: string; email?: string }) =>
  r.email || r.name || `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim();

const send = async () => {
  const valid = rows.value.filter((r) => !r.error);
  if (!valid.length) return;
  await saving.run(async () => {
    try {
      const res = await $fetch<{ created: number; results: { line: number; email: string; name: string; error: string | null }[] }>(
        "/api/hoa/invite-members",
        {
          method: "POST",
          body: {
            organizationId: props.organizationId,
            rows: valid.map((r) => ({
              line: r.line,
              firstName: r.firstName,
              lastName: r.lastName,
              email: r.email,
              unit: r.unit,
              type: r.memberType,
            })),
          },
        }
      );
      const skipped = [
        ...rows.value.filter((r) => r.error).map((r) => ({ line: r.line, label: label(r), error: r.error! })),
        ...res.results.filter((r) => r.error).map((r) => ({ line: r.line, label: label(r), error: r.error! })),
      ].sort((a, b) => a.line - b.line);
      result.value = { created: res.created, skipped };
      step.value = "done";
      emit("created", res.created);
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to send invitations"));
    }
  });
};
</script>

<template>
  <AppBottomSheet
    v-model:open="isOpen"
    title="Import members"
    :description="step === 'done' ? undefined : 'Each person gets an invitation to create their login.'"
    size="lg"
    :confirm-discard="step === 'input'"
  >
    <div :ref="saving.root" class="grid gap-4 py-2" data-testid="members-import-sheet">
      <!-- 1. Input -->
      <template v-if="step === 'input'">
        <div class="grid gap-1.5">
          <Label for="members-import-paste">One person per line: name, email, unit, owner or tenant</Label>
          <AppTextarea
            id="members-import-paste"
            v-model="text"
            rows="8"
            class="font-mono text-sm"
            placeholder="Jane Doe, jane@example.com, 101, owner&#10;Al Wu, al@example.com, 102, tenant"
          />
          <p class="type-meta">
            Paste from a spreadsheet or type with commas. Unit and type can be left out (type is owner if left out).
            A CSV with a header row (First name, Last name, Email, Unit, Type) works in any column order.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <input ref="fileInput" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="hidden" @change="onFile" />
          <AppButton variant="outline" size="sm" type="button" @click="fileInput?.click()">
            <Icon name="lucide:file-up" />
            Choose a CSV file
          </AppButton>
          <span v-if="fileName" class="type-meta">{{ fileName }}</span>
        </div>
        <p v-if="rows.length" class="type-meta" data-testid="members-import-summary">
          {{ rows.length }} row{{ rows.length === 1 ? "" : "s" }}<template v-if="counts.invalid"> · {{ counts.invalid }} with a problem</template>
        </p>
      </template>

      <!-- 2. Preview -->
      <template v-else-if="step === 'preview'">
        <p class="type-meta">
          {{ counts.valid }} to invite<template v-if="counts.invalid">, {{ counts.invalid }} will be skipped</template>.
        </p>
        <div class="max-h-[50dvh] overflow-auto rounded-md border t-border">
          <table class="w-full text-sm">
            <thead class="sticky top-0 t-bg">
              <tr class="text-left type-meta">
                <th class="px-3 py-2 font-medium">Line</th>
                <th class="px-3 py-2 font-medium">Name</th>
                <th class="px-3 py-2 font-medium">Email</th>
                <th class="px-3 py-2 font-medium">Unit</th>
                <th class="px-3 py-2 font-medium">Type</th>
                <th class="px-3 py-2 font-medium">Problem</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.line" class="border-t t-border" :data-error="r.error ? 'true' : undefined">
                <td class="px-3 py-1.5 t-text-muted tabular-nums">{{ r.line }}</td>
                <td class="px-3 py-1.5 font-medium">{{ `${r.firstName} ${r.lastName}`.trim() || "—" }}</td>
                <td class="px-3 py-1.5 break-all">{{ r.email || "—" }}</td>
                <td class="px-3 py-1.5">{{ r.unit || "—" }}</td>
                <td class="px-3 py-1.5 capitalize">{{ r.memberType }}</td>
                <td class="px-3 py-1.5" :class="r.error ? 'text-destructive' : 't-text-muted'">{{ r.error || "Ready" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- 3. Result -->
      <template v-else-if="result">
        <p class="type-section" data-testid="members-import-result">
          Invited {{ result.created }} member{{ result.created === 1 ? "" : "s" }}.
        </p>
        <div v-if="result.skipped.length" class="grid gap-1">
          <p class="type-meta">Skipped {{ result.skipped.length }}:</p>
          <ul class="grid gap-1 text-sm">
            <li v-for="s in result.skipped" :key="s.line">
              <span class="font-medium">Line {{ s.line }}<template v-if="s.label"> ({{ s.label }})</template>:</span>
              <span class="t-text-muted"> {{ s.error }}</span>
            </li>
          </ul>
        </div>
      </template>
    </div>

    <template #footer>
      <template v-if="step === 'input'">
        <AppButton variant="outline" type="button" @click="isOpen = false">Cancel</AppButton>
        <AppButton type="button" :disabled="!rows.length" @click="step = 'preview'">Preview</AppButton>
      </template>
      <template v-else-if="step === 'preview'">
        <AppButton variant="outline" type="button" @click="step = 'input'">Back</AppButton>
        <AppButton type="button" :saving="saving.is()" saving-label="Sending…" :disabled="!counts.valid" @click="send">
          Invite {{ counts.valid }} member{{ counts.valid === 1 ? "" : "s" }}
        </AppButton>
      </template>
      <AppButton v-else type="button" @click="isOpen = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>
