<!--
  ConnectionsAccessRefusal — why a Building access tab shows nothing, as one
  sentence (docs/spec-connections.md, "Routes"; connections-step3 notes).

    addon_required     the add-on is off; an admin gets a link to Setup
    no_connection      nothing connected; an admin gets a link to add one
    connection_paused  paused; an admin gets a link to resume it
    provider_*         the provider's failure, in our words; Try again
    view_not_logged    the view couldn't be logged, so nothing is shown; Try again

  A plain 404 never reaches here: the page sends the person away instead.
-->
<script setup lang="ts">
import type { ConnectionError } from "#core/app/composables/useConnections";

const props = defineProps<{ error: ConnectionError; admin: boolean }>();
const emit = defineEmits<{ retry: [] }>();
const { buildOrgPath } = useOrgNavigation();

const setupPath = computed(() => buildOrgPath("/admin/settings/connections"));
const view = computed(() => {
  const r = props.error.reason ?? "";
  if (r === "addon_required")
    return {
      icon: "lucide:lock",
      title: "Building access isn't turned on",
      text: props.admin
        ? "Building access is a paid add-on for this community. Turn it on in Setup › Connections, then connect your door-access system."
        : "Building access is a paid add-on that isn't on for this community. An admin can turn it on in Setup.",
      setup: props.admin ? "Open Setup › Connections" : null,
      retry: false,
    };
  if (r === "no_connection")
    return {
      icon: "lucide:plug",
      title: "No door-access system connected",
      text: props.admin ? "Connect your door-access system in Setup › Connections to see door activity here." : props.error.message,
      setup: props.admin ? "Add a connection" : null,
      retry: false,
    };
  if (r === "connection_paused")
    return {
      icon: "lucide:pause-circle",
      title: "The connection is paused",
      text: props.admin ? "Resume it in Setup › Connections to see door activity again." : props.error.message,
      setup: props.admin ? "Open Setup › Connections" : null,
      retry: false,
    };
  if (r.startsWith("provider_"))
    return {
      icon: "lucide:cloud-off",
      title: r === "provider_auth" ? "The door-access system refused us" : "The door-access system didn't answer",
      text: props.error.message,
      setup: props.admin && r === "provider_auth" ? "Replace the credentials" : null,
      retry: true,
    };
  if (r === "view_not_logged")
    return { icon: "lucide:scroll-text", title: "Not shown, because it couldn't be logged", text: props.error.message, setup: null, retry: true };
  return { icon: "lucide:alert-circle", title: "This couldn't be loaded", text: props.error.message, setup: null, retry: true };
});
</script>

<template>
  <div class="ios-card" role="alert" :data-refusal="error.reason ?? 'error'">
    <AppEmptyState :icon="view.icon" :title="view.title" :description="view.text" size="sm">
      <template v-if="view.setup || view.retry" #actions>
        <AppButton v-if="view.setup" as-child><NuxtLink :to="setupPath">{{ view.setup }}</NuxtLink></AppButton>
        <AppButton v-if="view.retry" variant="outline" data-testid="access-retry" @click="emit('retry')">Try again</AppButton>
      </template>
    </AppEmptyState>
  </div>
</template>
