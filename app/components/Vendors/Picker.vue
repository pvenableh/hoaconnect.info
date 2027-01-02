<!--
  VendorsPicker — the vendor field (docs/plan-finance-dashboard.md §4a).
  A search over the community's directory: a vendor's name and its other
  names (type "FPL", get Florida Power & Light). Nothing typed is ever saved
  as the vendor; a name that matches nothing offers Add "X" as a Vendor, after
  showing near matches ("Did you mean …?"). Picking tells the parent the
  vendor and its usual expense category.

  Used by the expense form and by Vendors to tidy. `category` is the expense
  category on the form; a vendor added here keeps it as its usual one.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

export interface PickedVendor {
  id: string;
  label: string;
  default_category: string | null;
}
interface Hit extends PickedVendor {
  matchedName?: string | null;
}

const props = defineProps<{
  orgId: string;
  /** The chosen vendor's id. */
  modelValue: string | null;
  /** Its name, shown while nothing is being searched. */
  label?: string | null;
  disabled?: boolean;
  /** The expense category now on the form; a vendor added here keeps it. */
  category?: string | null;
  /** Text to start the search with (Vendors to tidy). */
  seed?: string;
  /** A name to offer under the empty box: its matches, or adding it, without typing. */
  offer?: string;
  /** Where the offered name came from. */
  offerFrom?: string;
  /** A name with no match is handed back with `new`, for a parent that adds the vendor itself. */
  deferNew?: boolean;
  inputId?: string;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string | null]; picked: [vendor: PickedVendor | null]; new: [name: string] }>();

const q = ref(props.seed ?? "");
const hits = ref<Hit[]>([]);
const near = ref<Hit[]>([]);
const open = ref(false);
const searched = ref(false);
const saving = useSaving();

let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;
async function search() {
  const mine = ++seq;
  try {
    const r = await $fetch<{ vendors: Hit[]; near: Hit[] }>("/api/org/vendors", { query: { orgId: props.orgId, q: q.value.trim() || props.offer || "" } });
    if (mine !== seq) return;
    hits.value = r.vendors ?? [];
    near.value = r.near ?? [];
    searched.value = true;
  } catch (e) {
    if (mine === seq) toast.error(failureReason(e, "Couldn't search the vendors."));
  }
}
watch(q, (now) => {
  // Choosing empties the box; that must not open the search again.
  if (!now && !open.value) return;
  open.value = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(search, 180);
});
onBeforeUnmount(() => timer && clearTimeout(timer));
const start = () => {
  open.value = true;
  if (!searched.value) void search();
};
const offering = () => {
  if (!props.offer || props.modelValue || q.value) return;
  open.value = true;
  void search();
};
onMounted(() => {
  if (props.seed) void search();
  else offering();
});
watch(() => props.offer, offering);

function pick(v: PickedVendor | null) {
  emit("update:modelValue", v?.id ?? null);
  emit("picked", v);
  open.value = false;
  q.value = "";
  hits.value = [];
  near.value = [];
  searched.value = false;
}

const typed = computed(() => q.value.trim() || props.offer?.trim() || "");
const canAdd = computed(() => !!typed.value && searched.value && !hits.value.some((h) => h.label.toLowerCase() === typed.value.toLowerCase()));

async function add() {
  const name = typed.value;
  if (!name) return;
  if (props.deferNew) return emit("new", name);
  await saving.run(async () => {
    try {
      const r = await $fetch<{ vendor: PickedVendor }>("/api/org/vendors", {
        method: "POST",
        body: { orgId: props.orgId, name, default_category: props.category ?? null },
      });
      pick(r.vendor);
    } catch (e) {
      toast.error(failureReason(e, "Couldn't add that vendor. Try again."));
    }
  });
}
</script>

<template>
  <div class="space-y-2" data-testid="vendor-picker">
    <div v-if="modelValue && !open" class="flex items-center justify-between gap-3 min-h-11" data-testid="vendor-chosen">
      <span class="t-text break-words">{{ label || "Vendor" }}</span>
      <AppButton v-if="!disabled" type="button" variant="ghost" size="sm" @click="start">Change</AppButton>
    </div>
    <template v-else>
      <AppInput
        :id="inputId"
        v-model="q"
        :disabled="disabled"
        autocomplete="off"
        placeholder="Search vendors, e.g. FPL"
        @focus="start"
      />
      <div v-if="open && searched" class="space-y-1" data-testid="vendor-results">
        <p v-if="offer && !q && (hits.length || near.length || canAdd)" class="type-meta t-text-muted px-3 pt-1" data-testid="vendor-offer">{{ offerFrom ?? "From the bank's name:" }}</p>
        <AppButton
          v-for="h in hits"
          :key="h.id"
          type="button"
          variant="ghost"
          class="w-full min-h-11 justify-between gap-3 whitespace-normal text-left"
          :data-vendor="h.id"
          @click="pick(h)"
        >
          <span class="break-words">{{ h.label }}</span>
          <span v-if="h.matchedName" class="type-meta t-text-muted shrink-0">also "{{ h.matchedName }}"</span>
        </AppButton>
        <template v-if="!hits.length && near.length">
          <p class="type-meta t-text-muted px-3 pt-1">Did you mean one of these?</p>
          <AppButton
            v-for="h in near"
            :key="h.id"
            type="button"
            variant="ghost"
            class="w-full min-h-11 justify-start whitespace-normal text-left"
            :data-near="h.id"
            @click="pick(h)"
          >
            {{ h.label }}
          </AppButton>
        </template>
        <AppButton
          v-if="canAdd"
          type="button"
          variant="outline"
          class="w-full min-h-11 h-auto justify-start whitespace-normal wrap-anywhere text-left"
          :saving="saving.is()"
          saving-label="Adding…"
          data-testid="vendor-add-new"
          @click="add"
        >
          <Icon name="lucide:plus" class="size-4" />
          <template v-if="deferNew">New: {{ typed }}</template>
          <template v-else>Add "{{ typed }}" as a Vendor</template>
        </AppButton>
      </div>
      <AppButton v-if="modelValue" type="button" variant="ghost" size="sm" @click="open = false">Keep {{ label }}</AppButton>
    </template>
  </div>
</template>
