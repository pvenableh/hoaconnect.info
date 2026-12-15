<!--
  ConnectionsConnectionSheet — add a connection, or replace one's credentials
  (docs/spec-connections.md, "Pages" › Setup › Connections).

  Add: the provider (those that serve the card's category), a label, and the
  provider's credential fields. Replace: the credential fields only.

  Credentials are write-only. The inputs are password fields that start empty
  every time the sheet opens, are never prefilled, are cleared once the server
  has answered (a request that never got there keeps them to try again), and
  ask the browser not to offer saved passwords (autocomplete="new-password").
  The route seals them before the write and answers only the last four.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { Connection, ConnectionProviderOption } from "#core/app/composables/useConnections";
import { CATEGORY_LABELS, MAX_CONNECTION_LABEL_LENGTH, type ConnectionCategory, type ConnectionProvider } from "#core/shared/connections/records";

const props = withDefaults(
  defineProps<{
    open: boolean;
    category: ConnectionCategory;
    providers: ConnectionProviderOption[];
    /** Set to replace this connection's credentials instead of adding one. */
    replacing?: Connection | null;
  }>(),
  { replacing: null }
);
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [connection: Connection] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const api = useConnections();

/** Where each provider issues the credentials it asks for. */
const ISSUED_AT: Partial<Record<ConnectionProvider, { href: string; text: string }>> = {
  swiftlane: { href: "https://admin.swiftlane.com", text: "Swiftlane issues API tokens to a site's admins. Ask Swiftlane support if your console doesn't offer one." },
  verkada: {
    href: "https://command.verkada.com",
    text: "An org admin creates an API key in Verkada Command, under Organization Settings › Verkada API. Read-only camera access is enough.",
  },
};

const offered = computed(() => props.providers.filter((p) => p.categories.includes(props.category)));
const provider = ref<string>("");
const label = ref("");
const values = reactive<Record<string, string>>({});
const saving = useSaving();
const errorText = ref<string | null>(null);

const chosen = computed(() =>
  props.replacing ? props.providers.find((p) => p.provider === props.replacing!.provider) ?? null : offered.value.find((p) => p.provider === provider.value) ?? null
);
const fields = computed(() => chosen.value?.credentialFields ?? []);
const issuedAt = computed(() => (chosen.value ? ISSUED_AT[chosen.value.provider] ?? null : null));

function clearSecrets() {
  for (const k of Object.keys(values)) delete values[k];
}

watch(
  () => props.open,
  (open) => {
    clearSecrets();
    errorText.value = null;
    if (!open) return;
    provider.value = props.replacing ? props.replacing.provider : offered.value[0]?.provider ?? "";
    label.value = props.replacing ? props.replacing.label : "";
  },
  { immediate: true }
);
// A different provider asks for different fields: nothing typed for one goes to another.
watch(provider, clearSecrets);

const canSave = computed(() => {
  if (!chosen.value) return false;
  if (!props.replacing && !label.value.trim()) return false;
  if (props.replacing && !fields.value.length) return false;
  return fields.value.every((f) => (values[f.key] ?? "").trim());
});

async function save() {
  if (!canSave.value || !chosen.value) return;
  const option = chosen.value;
  await saving.run(async () => {
    errorText.value = null;
    const credentials = Object.fromEntries(fields.value.map((f) => [f.key, (values[f.key] ?? "").trim()]));
    try {
      const { connection } = props.replacing
        ? await api.update(props.replacing.id, { credentials })
        : await api.create({ provider: option.provider, category: props.category, label: label.value.trim(), credentials });
      toast.success(props.replacing ? "Credentials replaced" : "Connection added");
      emit("saved", connection);
      clearSecrets();
      isOpen.value = false;
    } catch (e) {
      const refusal = connectionErrorOf(e, props.replacing ? "The credentials could not be replaced." : "The connection could not be added.");
      errorText.value = refusal.message;
      // No status: the server never answered, so nothing was sent to clear.
      if (refusal.status !== null) clearSecrets();
    }
  });
}
</script>

<template>
  <AppBottomSheet
    v-model:open="isOpen"
    :title="replacing ? `Replace credentials for ${replacing.label}` : `Add a ${CATEGORY_LABELS[category].toLowerCase()} connection`"
    description="Credentials are sealed on our server. Nobody can read them back here, you included: to change one, replace it."
    size="sm"
  >
    <form id="connection-form" :ref="saving.root" class="grid gap-4 py-4" autocomplete="off" data-testid="connection-form" @submit.prevent="save">
      <template v-if="!replacing">
        <div class="grid gap-1.5">
          <Label for="connection-provider">Provider</Label>
          <Select v-model="provider">
            <AppSelectTrigger id="connection-provider" class="w-full" aria-label="Provider"><SelectValue placeholder="Choose a provider" /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="p in offered" :key="p.provider" :value="p.provider">{{ p.label }}</SelectItem>
            </AppSelectContent>
          </Select>
          <p v-if="!offered.length" class="text-sm t-text-muted">HOA Connect can't connect to a provider of this kind yet.</p>
        </div>
        <div class="grid gap-1.5">
          <Label for="connection-label">Name</Label>
          <AppInput id="connection-label" v-model="label" placeholder="Front entrance" :maxlength="MAX_CONNECTION_LABEL_LENGTH" />
          <p class="text-xs t-text-muted">Shown to admins only.</p>
        </div>
      </template>

      <div v-for="f in fields" :key="f.key" class="grid gap-1.5">
        <Label :for="`connection-cred-${f.key}`">{{ f.label }}</Label>
        <AppInput
          :id="`connection-cred-${f.key}`"
          v-model="values[f.key]"
          type="password"
          autocomplete="new-password"
          spellcheck="false"
          :data-credential="f.key"
          :placeholder="replacing?.secret_hint ? `Replaces the one ending …${replacing.secret_hint}` : ''"
        />
      </div>
      <p v-if="chosen && !fields.length" class="text-sm t-text-muted">This provider needs no credentials: it shows sample data only.</p>
      <p v-if="issuedAt" class="text-xs t-text-muted">
        {{ issuedAt.text }}
        <a :href="issuedAt.href" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">Open {{ chosen?.label }}</a>
      </p>

      <p v-if="errorText" role="alert" class="text-sm text-destructive" data-testid="connection-form-error">{{ errorText }}</p>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="connection-form" :saving="saving.is()" :disabled="!canSave">
        {{ replacing ? "Replace" : "Add connection" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
