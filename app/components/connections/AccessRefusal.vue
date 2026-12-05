<!--
  ConnectionsAccessRefusal — why a Building access tab shows nothing, as one
  sentence (docs/spec-connections.md, "Routes"; connections-step3 notes).

    addon_required     the add-on is off; an admin gets a link to Setup
    no_connection      nothing connected; an admin gets a link to add one
    connection_paused  paused; an admin gets a link to resume it
    provider_*         the provider's failure, in our words; Try again
    view_not_logged    the view couldn't be logged, so nothing is shown; Try again

  A plain 404 never reaches here: the page sends the person away instead.

  `category` words it for the Cameras tab ("cameras") or the door tabs
  (default).
-->
<script setup lang="ts">
import type { ConnectionError } from "#core/app/composables/useConnections";

const props = withDefaults(defineProps<{ error: ConnectionError; admin: boolean; category?: "access" | "cameras" }>(), { category: "access" });
const emit = defineEmits<{ retry: [] }>();
const { buildOrgPath } = useOrgNavigation();

const setupPath = computed(() => buildOrgPath("/admin/settings/connections"));
const CAMERAS = {
  feature: "Cameras",
  is: "are",
  system: "camera system",
  what: "camera snapshots",
};
const ACCESS = {
  feature: "Building access",
  is: "is",
  system: "door-access system",
  what: "door activity",
};
const view = computed(() => {
  const r = props.error.reason ?? "";
  const w = props.category === "cameras" ? CAMERAS : ACCESS;
  if (r === "addon_required")
    return {
      icon: "lucide:lock",
      title: `${w.feature} ${w.is === "are" ? "aren't" : "isn't"} turned on`,
      text: props.admin
        ? `${w.feature} ${w.is} a paid add-on for this community. Turn it on in Setup › Connections, then connect your ${w.system}.`
        : `${w.feature} ${w.is} a paid add-on that isn't on for this community. An admin can turn it on in Setup.`,
      setup: props.admin ? "Open Setup › Connections" : null,
      retry: false,
    };
  if (r === "no_connection")
    return {
      icon: "lucide:plug",
      title: `No ${w.system} connected`,
      text: props.admin ? `Connect your ${w.system} in Setup › Connections to see ${w.what} here.` : props.error.message,
      setup: props.admin ? "Add a connection" : null,
      retry: false,
    };
  if (r === "connection_paused")
    return {
      icon: "lucide:pause-circle",
      title: "The connection is paused",
      text: props.admin ? `Resume it in Setup › Connections to see ${w.what} again.` : props.error.message,
      setup: props.admin ? "Open Setup › Connections" : null,
      retry: false,
    };
  if (r.startsWith("provider_"))
    return {
      icon: "lucide:cloud-off",
      title: r === "provider_auth" ? `The ${w.system} refused us` : `The ${w.system} didn't answer`,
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
