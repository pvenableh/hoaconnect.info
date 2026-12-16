<!--
  PhoneLineNumberSheet — "Choose a number" (docs/spec-phone-line.md §14.4):
  an area code, a search, one number to pick, and Get this number.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { PhoneNumberOption } from "#core/app/composables/usePhoneLine";
import { failureReason } from "#core/shared/failure-reason";
import type { PhoneState } from "#core/shared/phone/types";

const props = defineProps<{ open: boolean; /** The community's phone, to start the area code from. */ areaCode?: string | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; bought: [state: PhoneState, label: string]; unfinished: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const api = usePhoneLine();
const area = ref("");
const results = ref<PhoneNumberOption[] | null>(null);
const searchedFor = ref("");
const picked = ref<string>("");
const errorText = ref<string | null>(null);
const searching = useSaving();
const buying = useSaving();

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    area.value = (props.areaCode ?? "").replace(/\D/g, "").slice(0, 3);
    results.value = null;
    picked.value = "";
    errorText.value = null;
  },
  { immediate: true },
);

const validArea = computed(() => /^\d{3}$/.test(area.value));

async function search() {
  if (!validArea.value) {
    errorText.value = "Enter a three-digit area code.";
    return;
  }
  await searching.run(async () => {
    errorText.value = null;
    try {
      const res = await api.numbers(area.value);
      results.value = res.numbers;
      searchedFor.value = area.value;
      picked.value = "";
    } catch (e) {
      results.value = null;
      errorText.value = failureReason(e, "We couldn't reach the phone company. Try again in a minute.");
    }
  });
}

async function buy() {
  const chosen = results.value?.find((n) => n.number === picked.value);
  if (!chosen) return;
  await buying.run(async () => {
    errorText.value = null;
    try {
      const state = await api.buy(chosen.number);
      toast.success(`${chosen.label} is yours`);
      emit("bought", state, chosen.label);
      isOpen.value = false;
    } catch (e: any) {
      const message = failureReason(e, "We couldn't get that number. Try again in a minute.");
      const reason = e?.data?.data?.reason ?? e?.data?.reason;
      // The number may already be theirs: picking another here would be wrong, so the page shows where it stands.
      if (reason === "setup_unfinished" || reason === "setting_up") {
        toast.error(message);
        emit("unfinished");
        isOpen.value = false;
        return;
      }
      errorText.value = message;
      // Someone else took it: the list is stale, so look again.
      if (reason === "number_taken") {
        await search();
        errorText.value ??= message;
      }
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Choose a number" size="sm">
    <form :ref="searching.root" class="grid gap-4 py-4" data-testid="phone-number-form" @submit.prevent="search">
      <div class="grid gap-1.5">
        <Label for="phone-area">Area code</Label>
        <div class="flex items-center gap-2">
          <AppInput id="phone-area" v-model="area" inputmode="numeric" autocomplete="off" maxlength="3" class="w-28" placeholder="510" />
          <AppButton type="submit" variant="outline" :saving="searching.is()" saving-label="Searching…" :disabled="!validArea">Search</AppButton>
        </div>
      </div>
      <p v-if="errorText" role="alert" class="type-meta text-destructive" data-testid="phone-number-error">{{ errorText }}</p>
    </form>

    <div class="pb-2" data-testid="phone-number-results" aria-live="polite">
      <p v-if="results === null" class="type-meta t-text-muted">Enter an area code to see numbers near you.</p>
      <p v-else-if="!results.length" class="type-meta t-text-muted">No numbers are free in {{ searchedFor }} right now. Try a nearby area code.</p>
      <fieldset v-else :ref="buying.root" class="grid gap-1">
        <legend class="sr-only">Numbers near {{ searchedFor }}</legend>
        <label
          v-for="n in results"
          :key="n.number"
          class="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 cursor-pointer"
          :class="picked === n.number ? 't-bg-subtle' : ''"
        >
          <input v-model="picked" type="radio" name="phone-number" :value="n.number" class="size-4 accent-[var(--primary)]" />
          <span class="type-body t-text tabular-nums">{{ n.label }} · {{ n.place }}</span>
        </label>
      </fieldset>
    </div>

    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="button" :saving="buying.is()" saving-label="Getting your number…" :disabled="!picked" data-phone-buy @click="buy">Get this number</AppButton>
    </template>
  </AppBottomSheet>
</template>
