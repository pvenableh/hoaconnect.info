<!--
  PhoneLineCalls — the call list (docs/spec-phone-line.md §14.9). Used on the
  admin page (all calls, All and Voicemail) and on the voicemail page (only what
  this person may hear). Newest first, 50 at a time. A voicemail the viewer may
  hear opens to its player and transcript; someone else's is a row with whose it
  is and nothing to open. `openId` opens one on arrival (`?call=`).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { callLine, notYoursLine } from "#core/app/composables/usePhoneLine";
import { failureReason } from "#core/shared/failure-reason";
import type { PhoneCall } from "#core/shared/phone/types";

const props = defineProps<{
  scope: "admin" | "mine";
  /** A call to open once the list has it. */
  openId?: string | null;
}>();
const emit = defineEmits<{ "update:openId": [id: string | null] }>();

const api = usePhoneLine();
const filter = ref<"all" | "voicemail">("all");
const calls = ref<PhoneCall[]>([]);
const more = ref(false);
const page = ref(1);
const loaded = ref(false);
const failed = ref(false);
const loadingMore = useSaving();
const open = ref<string | null>(props.openId ?? null);
const missing = ref(false);

const FILTERS = [
  { value: "all", label: "All" },
  { value: "voicemail", label: "Voicemail" },
];

const fetchPage = (n: number) => (props.scope === "mine" ? api.voicemails(n) : api.calls(n, filter.value));

async function load() {
  failed.value = false;
  try {
    page.value = 1;
    const res = await fetchPage(1);
    calls.value = res.calls;
    more.value = res.more;
    // A message named in the address may sit below the first page.
    let tries = 0;
    while (props.openId && !calls.value.some((c) => c.id === props.openId) && more.value && tries < 4) {
      page.value += 1;
      const next = await fetchPage(page.value);
      calls.value = [...calls.value, ...next.calls];
      more.value = next.more;
      tries += 1;
    }
    missing.value = !!props.openId && !calls.value.some((c) => c.id === props.openId && canOpen(c));
    if (missing.value) open.value = null;
  } catch {
    failed.value = true;
  } finally {
    loaded.value = true;
  }
}

async function showMore() {
  await loadingMore.run(async () => {
    try {
      const res = await fetchPage(page.value + 1);
      page.value += 1;
      calls.value = [...calls.value, ...res.calls];
      more.value = res.more;
    } catch (e) {
      toast.error(failureReason(e, "We couldn't load more. Try again."));
    }
  });
}

const canOpen = (c: PhoneCall) => !!c.voicemail?.message;
function toggle(c: PhoneCall) {
  open.value = open.value === c.id ? null : c.id;
  emit("update:openId", open.value);
}
function onHeard(id: string, heardAt: string) {
  calls.value = calls.value.map((c) => (c.id === id && c.voicemail ? { ...c, voicemail: { ...c.voicemail, heardAt } } : c));
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const unheard = (c: PhoneCall) => canOpen(c) && !c.voicemail?.heardAt;

watch(filter, () => void load());
// Another message named while the page is already open (a notification clicked here): open that one.
watch(
  () => props.openId,
  (id) => {
    open.value = id ?? null;
    missing.value = false;
    if (id) void load();
  },
);
onMounted(load);
</script>

<template>
  <div class="space-y-3" data-testid="phone-calls">
    <AppTabLine v-if="scope === 'admin'" v-model="filter" :items="FILTERS" label="Calls" />

    <p v-if="missing" role="status" class="type-meta t-text-muted" data-testid="phone-call-missing">That message isn't available.</p>

    <div v-if="!loaded" class="space-y-2" aria-label="Loading calls" role="status">
      <Skeleton v-for="n in 3" :key="n" class="h-14 w-full rounded-xl" />
    </div>
    <div v-else-if="failed" class="ios-card">
      <AppEmptyState icon="lucide:phone" title="We couldn't load your calls." size="sm">
        <template #actions><AppButton variant="outline" @click="load()">Try again</AppButton></template>
      </AppEmptyState>
    </div>
    <AppGroupedList
      v-else
      as="ul"
      aria-label="Calls"
      :empty="!calls.length"
      :empty-icon="scope === 'mine' || filter === 'voicemail' ? 'lucide:voicemail' : 'lucide:phone'"
      :empty-title="scope === 'mine' ? 'No voicemails for you' : filter === 'voicemail' ? 'No voicemails' : 'No calls yet'"
      :empty-description="scope === 'mine' ? 'Messages left for you on the community phone line show up here.' : filter === 'voicemail' ? undefined : 'Calls to your number show up here.'"
    >
      <li v-for="c in calls" :key="c.id" :data-call="c.id" :data-outcome="c.outcome">
        <AppGroupedRow
          :button="canOpen(c)"
          :title="c.from"
          :meta="callLine(c)"
          :trailing="when(c.at)"
          :status="unheard(c) ? 'ok' : undefined"
          :status-label="unheard(c) ? 'Not heard yet' : undefined"
          :aria-expanded="canOpen(c) ? open === c.id : undefined"
          @click="canOpen(c) && toggle(c)"
        />
        <p v-if="notYoursLine(c)" class="type-meta t-text-muted px-4 pb-3 -mt-1" data-testid="phone-not-yours">{{ notYoursLine(c) }}</p>
        <PhoneLineCallDetail v-if="open === c.id && canOpen(c)" :call="c" @heard="onHeard" />
      </li>
    </AppGroupedList>

    <AppButton v-if="loaded && more" variant="outline" class="w-full sm:w-auto" :saving="loadingMore.is()" saving-label="Loading…" data-phone-show-more @click="showMore">
      Show more
    </AppButton>
  </div>
</template>
