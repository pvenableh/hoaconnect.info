<script setup lang="ts">
/**
 * Add several units at once (docs/plan-operate-first-ux.md Session 4).
 *
 * Input (a floors-and-numbering pattern, or pasted rows), then a preview with
 * each row's error, then one request that creates the valid rows. The result
 * says how many went in and lists what was skipped and why — the server's
 * answer, which checks the rows again against the units as they are now.
 */
import { toast } from "vue-sonner";
import {
  unitsFromPattern,
  unitsFromRows,
  countRows,
  type BulkUnitRow,
  type BulkUnitStatus,
} from "#core/shared/units/bulk-units";

const props = defineProps<{
  open: boolean;
  organizationId: string;
  /** Unit numbers the community already has. */
  existing: string[];
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; created: [count: number] }>();

const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

type Step = "input" | "preview" | "done";
const step = ref<Step>("input");
const mode = ref<"pattern" | "rows">("pattern");
const modeItems = [
  { value: "pattern", label: "Pattern", icon: "lucide:building" },
  { value: "rows", label: "Paste a list", icon: "lucide:clipboard-list" },
];

const pattern = reactive({
  prefix: "",
  floorFrom: 1,
  floorTo: 10,
  unitFrom: 1,
  unitTo: 4,
  digits: 2,
  status: "active" as BulkUnitStatus,
});
const pasted = ref("");
const saving = ref(false);
const result = ref<{ created: number; skipped: { line: number; unit_number: string; error: string }[] } | null>(null);

const built = computed<{ rows: BulkUnitRow[]; error: string | null }>(() => {
  if (mode.value === "pattern") {
    return unitsFromPattern(
      {
        prefix: pattern.prefix,
        floorFrom: Number(pattern.floorFrom),
        floorTo: Number(pattern.floorTo),
        unitFrom: Number(pattern.unitFrom),
        unitTo: Number(pattern.unitTo),
        digits: Number(pattern.digits),
        status: pattern.status,
      },
      props.existing
    );
  }
  return { rows: unitsFromRows(pasted.value, props.existing), error: null };
});
const counts = computed(() => countRows(built.value.rows));
const sample = computed(() => {
  const r = built.value.rows;
  if (!r.length) return "";
  return r.length <= 3 ? r.map((x) => x.unit_number).join(", ") : `${r[0]!.unit_number}, ${r[1]!.unit_number} … ${r[r.length - 1]!.unit_number}`;
});

const reset = () => {
  step.value = "input";
  result.value = null;
  saving.value = false;
};
watch(
  () => props.open,
  (v) => {
    if (v) reset();
  }
);

const create = async () => {
  const valid = built.value.rows.filter((r) => !r.error);
  if (!valid.length) return;
  saving.value = true;
  try {
    const res = await $fetch<{ created: number; results: { line: number; unit_number: string; error: string | null }[] }>(
      "/api/hoa/units/bulk-create",
      {
        method: "POST",
        body: {
          organizationId: props.organizationId,
          units: valid.map((r) => ({ line: r.line, unit_number: r.unit_number, status: r.status })),
        },
      }
    );
    const skipped = [
      ...built.value.rows.filter((r) => r.error),
      ...res.results.filter((r) => r.error),
    ].map((r) => ({ line: r.line, unit_number: r.unit_number, error: r.error! }));
    skipped.sort((a, b) => a.line - b.line);
    result.value = { created: res.created, skipped };
    step.value = "done";
    emit("created", res.created);
  } catch (error: any) {
    toast.error(error?.data?.message || "Failed to add units");
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <AppBottomSheet
    v-model:open="isOpen"
    title="Add several units"
    :description="step === 'done' ? undefined : 'From a floor-and-number pattern, or a pasted list.'"
    size="lg"
    :confirm-discard="step === 'input'"
  >
    <div class="grid gap-4 py-2" data-testid="bulk-units-sheet">
      <!-- 1. Input -->
      <template v-if="step === 'input'">
        <AppSegmentedControl v-model="mode" :items="modeItems" size="sm" fill label="How to add units" />

        <div v-if="mode === 'pattern'" class="grid gap-3">
          <div class="grid grid-cols-2 gap-3">
            <div class="grid gap-1.5">
              <Label for="bulk-floor-from">First floor</Label>
              <AppInput id="bulk-floor-from" v-model.number="pattern.floorFrom" type="number" min="0" inputmode="numeric" />
            </div>
            <div class="grid gap-1.5">
              <Label for="bulk-floor-to">Last floor</Label>
              <AppInput id="bulk-floor-to" v-model.number="pattern.floorTo" type="number" min="0" inputmode="numeric" />
            </div>
            <div class="grid gap-1.5">
              <Label for="bulk-unit-from">First unit on a floor</Label>
              <AppInput id="bulk-unit-from" v-model.number="pattern.unitFrom" type="number" min="0" inputmode="numeric" />
            </div>
            <div class="grid gap-1.5">
              <Label for="bulk-unit-to">Last unit on a floor</Label>
              <AppInput id="bulk-unit-to" v-model.number="pattern.unitTo" type="number" min="0" inputmode="numeric" />
            </div>
            <div class="grid gap-1.5">
              <Label for="bulk-digits">Digits per unit</Label>
              <AppInput id="bulk-digits" v-model.number="pattern.digits" type="number" min="1" max="4" inputmode="numeric" />
            </div>
            <div class="grid gap-1.5">
              <Label for="bulk-prefix">Prefix (optional)</Label>
              <AppInput id="bulk-prefix" v-model="pattern.prefix" placeholder="B-" />
            </div>
          </div>
          <div class="grid gap-1.5">
            <Label for="bulk-status">Status</Label>
            <select id="bulk-status" v-model="pattern.status" class="w-full p-2 border rounded">
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div v-else class="grid gap-1.5">
          <Label for="bulk-units-paste">One unit per line</Label>
          <AppTextarea
            id="bulk-units-paste"
            v-model="pasted"
            rows="8"
            class="font-mono text-sm"
            placeholder="101&#10;102&#10;103, inactive"
          />
          <p class="type-meta">Add a status after a tab or a comma: active or inactive. Active if left out.</p>
        </div>

        <p v-if="built.error" class="type-meta text-destructive" role="alert">{{ built.error }}</p>
        <p v-else-if="built.rows.length" class="type-meta" data-testid="bulk-units-summary">
          {{ built.rows.length }} unit{{ built.rows.length === 1 ? "" : "s" }}: {{ sample }}
          <template v-if="counts.invalid"> · {{ counts.invalid }} with a problem</template>
        </p>
      </template>

      <!-- 2. Preview -->
      <template v-else-if="step === 'preview'">
        <p class="type-meta">
          {{ counts.valid }} to add<template v-if="counts.invalid">, {{ counts.invalid }} will be skipped</template>.
        </p>
        <div class="max-h-[50dvh] overflow-auto rounded-md border t-border">
          <table class="w-full text-sm">
            <thead class="sticky top-0 t-bg">
              <tr class="text-left type-meta">
                <th class="px-3 py-2 font-medium">Line</th>
                <th class="px-3 py-2 font-medium">Unit</th>
                <th class="px-3 py-2 font-medium">Status</th>
                <th class="px-3 py-2 font-medium">Problem</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in built.rows" :key="r.line" class="border-t t-border" :data-error="r.error ? 'true' : undefined">
                <td class="px-3 py-1.5 t-text-muted tabular-nums">{{ r.line }}</td>
                <td class="px-3 py-1.5 font-medium">{{ r.unit_number || "—" }}</td>
                <td class="px-3 py-1.5 capitalize">{{ r.status }}</td>
                <td class="px-3 py-1.5" :class="r.error ? 'text-destructive' : 't-text-muted'">{{ r.error || "Ready" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- 3. Result -->
      <template v-else-if="result">
        <p class="type-section" data-testid="bulk-units-result">
          Added {{ result.created }} unit{{ result.created === 1 ? "" : "s" }}.
        </p>
        <div v-if="result.skipped.length" class="grid gap-1">
          <p class="type-meta">Skipped {{ result.skipped.length }}:</p>
          <ul class="grid gap-1 text-sm">
            <li v-for="s in result.skipped" :key="s.line">
              <span class="font-medium">Line {{ s.line }}<template v-if="s.unit_number"> ({{ s.unit_number }})</template>:</span>
              <span class="t-text-muted"> {{ s.error }}</span>
            </li>
          </ul>
        </div>
      </template>
    </div>

    <template #footer>
      <template v-if="step === 'input'">
        <AppButton variant="outline" type="button" @click="isOpen = false">Cancel</AppButton>
        <AppButton type="button" :disabled="!built.rows.length" @click="step = 'preview'">Preview</AppButton>
      </template>
      <template v-else-if="step === 'preview'">
        <AppButton variant="outline" type="button" :disabled="saving" @click="step = 'input'">Back</AppButton>
        <AppButton type="button" :disabled="!counts.valid || saving" @click="create">
          {{ saving ? "Adding…" : `Add ${counts.valid} unit${counts.valid === 1 ? "" : "s"}` }}
        </AppButton>
      </template>
      <AppButton v-else type="button" @click="isOpen = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>
