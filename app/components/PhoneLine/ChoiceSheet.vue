<!--
  PhoneLineChoiceSheet — "Add a choice" / "Edit choice" (docs/spec-phone-line.md
  §14.5): who it rings (a board seat, a person, another number, voicemail only),
  its name with the live "Callers hear" line, its key and whether it is on.
  Names only: nobody's phone number is read here.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { callersHear, seatLabel, seatWords, type PhoneEntryBody } from "#core/app/composables/usePhoneLine";
import { failureReason } from "#core/shared/failure-reason";
import { localIsoDate } from "#core/shared/phone/hours";
import { LABEL_MAX } from "#core/shared/phone/limits";
import { MENU_KEYS, seatHolder } from "#core/shared/phone/menu";
import { BOARD_SEATS, type BoardSeat, type PhoneEntry, type TargetKind } from "#core/shared/phone/types";

const props = defineProps<{
  open: boolean;
  /** The choice being edited; null adds one. */
  entry: PhoneEntry | null;
  entries: PhoneEntry[];
  orgId: string;
  timeZone: string;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [entries: PhoneEntry[], message: string] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const api = usePhoneLine();
const { confirm } = useConfirm();
const saving = useSaving();
const removing = useSaving();

const KINDS: { kind: TargetKind; title: string; text: string }[] = [
  { kind: "board_seat", title: "A board seat", text: "Rings whoever holds the seat, even after an election." },
  { kind: "member", title: "A person", text: "Rings one member or manager." },
  { kind: "number", title: "Another number", text: "For a management office or vendor." },
  { kind: "voicemail", title: "Voicemail only", text: "Takes a message for the admins." },
];

const kind = ref<TargetKind>("board_seat");
const seat = ref<BoardSeat>("president");
const memberId = ref("");
const number = ref("");
const label = ref("");
const labelTouched = ref(false);
const key = ref<number>(1);
const active = ref(true);
const errorText = ref<string | null>(null);

// ---- Who holds the seats, and who the members are (names only) --------------
const holders = ref<Partial<Record<BoardSeat, string | null>>>({});
const holdersKnown = ref(false);
const members = ref<{ id: string; name: string }[]>([]);
const { list: listBoard } = useDirectusItems("hoa_board_members");
const { list: listMembers } = useDirectusItems("hoa_members");
const nameOf = (m: any) => [m?.first_name, m?.last_name].filter(Boolean).join(" ") || "Member";

async function loadPeople() {
  if (!props.orgId) return;
  const [board, people] = await Promise.all([
    listBoard({
      fields: ["title", "status", "term_start", "term_end", "hoa_member.id", "hoa_member.first_name", "hoa_member.last_name"],
      filter: { _and: [{ status: { _eq: "published" } }, { hoa_member: { organization: { _eq: props.orgId } } }] },
      limit: -1,
    } as any).catch(() => null),
    listMembers({
      fields: ["id", "first_name", "last_name"],
      filter: { organization: { _eq: props.orgId }, status: { _eq: "active" } },
      sort: ["first_name", "last_name"],
      limit: 500,
    } as any).catch(() => []),
  ]);
  members.value = ((people as any[]) || []).map((m) => ({ id: m.id, name: nameOf(m) }));
  if (!board) return;
  const rows = (board as any[]).map((b) => ({ title: b.title, status: b.status, term_start: b.term_start, term_end: b.term_end, member: b.hoa_member?.id ?? null }));
  const today = localIsoDate(props.timeZone, new Date());
  const names: Partial<Record<BoardSeat, string | null>> = {};
  for (const s of BOARD_SEATS) {
    const held = seatHolder(rows, s, today);
    const person = (board as any[]).find((b) => b.hoa_member?.id === held?.member)?.hoa_member;
    names[s] = held ? nameOf(person) : null;
  }
  holders.value = names;
  holdersKnown.value = true;
}

const lowestFree = () => MENU_KEYS.find((k) => !props.entries.some((e) => e.key === k && e.id !== props.entry?.id)) ?? 1;

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    errorText.value = null;
    const e = props.entry;
    labelTouched.value = !!e;
    kind.value = e?.target.kind ?? "board_seat";
    seat.value = e?.target.kind === "board_seat" ? e.target.title : "president";
    memberId.value = e?.target.kind === "member" ? (e.target.memberId ?? "") : "";
    number.value = e?.target.kind === "number" ? e.target.number : "";
    label.value = e?.label ?? seatLabel("president");
    key.value = e?.key ?? lowestFree();
    active.value = e?.active ?? true;
    void loadPeople();
  },
  { immediate: true },
);

// A seat names itself until the admin writes their own name.
watch([kind, seat], () => {
  if (labelTouched.value) return;
  label.value = kind.value === "board_seat" ? seatLabel(seat.value) : "";
});

const swapsWith = computed(() => props.entries.find((e) => e.key === key.value && e.id !== props.entry?.id) ?? null);
const screened = computed(() => kind.value === "board_seat" || kind.value === "member");
const hear = computed(() => callersHear(label.value));
const canSave = computed(() => {
  if (!label.value.trim()) return false;
  if (kind.value === "member") return !!memberId.value;
  if (kind.value === "number") return !!number.value.trim();
  return true;
});

function target(): PhoneEntryBody["target"] {
  switch (kind.value) {
    case "board_seat":
      return { kind: "board_seat", title: seat.value };
    case "member":
      return { kind: "member", memberId: memberId.value };
    case "number":
      return { kind: "number", number: number.value.trim() };
    default:
      return { kind: "voicemail" };
  }
}

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    errorText.value = null;
    const body: PhoneEntryBody = { key: key.value, label: label.value.trim(), active: active.value, target: target() };
    try {
      const res = props.entry ? await api.updateEntry(props.entry.id, body) : await api.addEntry(body);
      toast.success(props.entry ? "Choice saved" : "Choice added");
      emit("saved", res.entries, props.entry ? "Choice saved" : "Choice added");
      isOpen.value = false;
    } catch (e) {
      errorText.value = failureReason(e, "We couldn't save this choice. Try again.");
    }
  });
}

async function remove() {
  const e = props.entry;
  if (!e) return;
  const ok = await confirm({
    title: `Remove '${e.label}'?`,
    body: "Callers won't hear this choice anymore.",
    confirmLabel: "Remove",
    destructive: true,
  });
  if (!ok) return;
  await removing.run(async () => {
    try {
      const res = await api.removeEntry(e.id);
      toast.success("Choice removed");
      emit("saved", res.entries, "Choice removed");
      isOpen.value = false;
    } catch (err) {
      errorText.value = failureReason(err, "We couldn't remove this choice. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="entry ? 'Edit choice' : 'Add a choice'" size="md">
    <form id="phone-choice-form" :ref="saving.root" class="grid gap-5 py-4" data-testid="phone-choice-form" @submit.prevent="save">
      <fieldset class="grid gap-2">
        <legend class="type-label t-text mb-1">Who should it ring?</legend>
        <label
          v-for="k in KINDS"
          :key="k.kind"
          class="flex min-h-11 items-start gap-3 py-2 cursor-pointer"
          :data-kind="k.kind"
        >
          <input v-model="kind" type="radio" name="phone-kind" :value="k.kind" class="mt-1 size-4 accent-[var(--primary)]" />
          <span class="min-w-0">
            <span class="type-card t-text block">{{ k.title }}</span>
            <span class="type-meta t-text-muted block">{{ k.text }}</span>
          </span>
        </label>
      </fieldset>

      <fieldset v-if="kind === 'board_seat'" class="grid gap-1" data-testid="phone-seats">
        <legend class="sr-only">Board seat</legend>
        <label v-for="s in BOARD_SEATS" :key="s" class="flex min-h-11 items-center gap-3 px-1 cursor-pointer" :data-seat="s">
          <input v-model="seat" type="radio" name="phone-seat" :value="s" class="size-4 accent-[var(--primary)]" />
          <span class="type-body t-text capitalize">{{ seatWords(s) }}</span>
          <span v-if="holdersKnown" class="type-meta t-text-muted">{{ holders[s] ?? "Nobody right now" }}</span>
        </label>
      </fieldset>

      <div v-else-if="kind === 'member'" class="grid gap-1.5">
        <Label for="phone-member">Person</Label>
        <Select v-model="memberId">
          <AppSelectTrigger id="phone-member" class="w-full" aria-label="Person"><SelectValue placeholder="Choose a person" /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="m in members" :key="m.id" :value="m.id">{{ m.name }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>

      <div v-else-if="kind === 'number'" class="grid gap-1.5">
        <Label for="phone-other-number">Phone number</Label>
        <AppInput id="phone-other-number" v-model="number" type="tel" inputmode="tel" autocomplete="off" placeholder="(555) 222-3333" />
        <p class="type-meta t-text-muted">If nobody answers there, their own voicemail may pick up, and the message stays with them.</p>
      </div>

      <p v-if="screened" class="type-meta t-text-muted" data-testid="phone-screen-note">
        They'll hear who the call is for and press 1 to take it. Their number is never shown to callers.
      </p>

      <div class="grid gap-1.5">
        <Label for="phone-choice-label">Name</Label>
        <AppInput id="phone-choice-label" v-model="label" :maxlength="LABEL_MAX" autocomplete="off" @input="labelTouched = true" />
        <p class="type-meta t-text-secondary" data-testid="phone-hear">Callers hear: "{{ hear }}"</p>
        <p v-if="kind === 'member'" class="type-meta t-text-muted">Try a job rather than a name, like 'the property manager'.</p>
      </div>

      <div class="grid gap-1.5">
        <Label for="phone-choice-key">Key</Label>
        <Select :model-value="String(key)" @update:model-value="(v) => (key = Number(v))">
          <AppSelectTrigger id="phone-choice-key" class="w-28" aria-label="Key"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="k in MENU_KEYS" :key="k" :value="String(k)">{{ k }}</SelectItem>
          </AppSelectContent>
        </Select>
        <p v-if="swapsWith" class="type-meta t-text-muted" data-testid="phone-swap">Swaps with {{ swapsWith.label }}</p>
      </div>

      <div class="flex items-center justify-between gap-3">
        <Label for="phone-choice-on">On</Label>
        <AppSwitch id="phone-choice-on" v-model="active" />
      </div>

      <p v-if="errorText" role="alert" class="type-meta text-destructive" data-testid="phone-choice-error">{{ errorText }}</p>
    </form>

    <template #footer>
      <AppButton v-if="entry" type="button" variant="ghost" class="mr-auto text-destructive" :saving="removing.is()" saving-label="Removing…" data-phone-remove @click="remove">
        Remove choice
      </AppButton>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="phone-choice-form" :saving="saving.is()" :disabled="!canSave">Save</AppButton>
    </template>
  </AppBottomSheet>
</template>
