<script setup lang="ts">
definePageMeta({
  middleware: ["channel-access", "subscription"],
  layout: "auth",
  // The Messages app: full height inside the workspace shell, with its own
  // header; at 1024px and up the rail slides off until the roster's toggle.
  immersive: true,
  // No route animation when switching channels — just swap the content.
  pageTransition: false,
});

const route = useRoute();
const { selectedOrgId } = await useSelectedOrg();
const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain } = useCurrentDomainAccess();

const orgId = computed(() => selectedOrgId.value);
const isAdmin = computed(() => isAdminOfCurrentDomain.value);
const canManage = computed(() => isAdmin.value || isBoardMemberOfCurrentDomain.value);

const channelSlug = computed(() => route.params.channel as string);
const highlightMessageId = computed(() => route.query.message as string | undefined);

// Notifications and emails name a channel by its id, and a mention adds
// #message-<id>. The thread is addressed by slug, so swap one for the other in
// place (no history entry) and carry the message into ?message=.
const router = useRouter();
const { buildOrgPath } = useOrgNavigation();
const { list: listChannels } = useDirectusItems("hoa_channels");
const isChannelId = (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
async function resolveChannelLink() {
  const param = channelSlug.value;
  if (!param || !isChannelId(param) || !orgId.value) return;
  try {
    const rows = await listChannels({
      filter: { id: { _eq: param }, organization: { _eq: orgId.value } },
      fields: ["slug"],
      limit: 1,
    });
    const slug = (rows?.[0] as any)?.slug;
    if (!slug || channelSlug.value !== param) return;
    const message = route.hash.startsWith("#message-") ? route.hash.slice("#message-".length) : null;
    await router.replace({
      path: buildOrgPath(`/admin/channels/${slug}`),
      query: { ...route.query, ...(message ? { message } : {}) },
    });
  } catch {
    // Not readable: the thread says the channel wasn't found.
  }
}
onMounted(resolveChannelLink);
watch([channelSlug, orgId], resolveChannelLink);

// Anchor the AI assistant to the open channel. The route carries the slug, so we
// resolve the channel id (the dossier keys on id) client-side and set focus.
const { setContext: setAiFocus, clearContext: clearAiFocus } = useAiContext();
const { list: listChannelsForFocus } = useDirectusItems("hoa_channels");
async function syncChannelFocus() {
  const slug = channelSlug.value;
  if (!slug || !orgId.value) return clearAiFocus();
  try {
    const rows = await listChannelsForFocus({
      filter: { slug: { _eq: slug }, organization: { _eq: orgId.value } },
      fields: ["id", "name"],
      limit: 1,
    });
    const ch = rows?.[0] as any;
    if (ch?.id) setAiFocus({ entityType: "channel", entityId: String(ch.id), label: `#${ch.name || slug}` });
    else clearAiFocus();
  } catch {
    clearAiFocus();
  }
}
onMounted(syncChannelFocus);
watch(channelSlug, syncChannelFocus);
onBeforeUnmount(clearAiFocus);

</script>

<template>
  <div class="h-full min-h-0">
    <ClientOnly>
      <template #fallback>
        <div class="h-full flex items-center justify-center"><div class="spinner-ios" /></div>
      </template>
      <ChannelsWorkspace
        v-if="orgId"
        :organization-id="orgId"
        :is-admin="isAdmin"
        :can-manage="canManage"
        :channel-slug="channelSlug"
        :highlight-message-id="highlightMessageId"
      />
    </ClientOnly>
  </div>
</template>
