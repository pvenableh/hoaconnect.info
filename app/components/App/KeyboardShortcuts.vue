<!--
  AppKeyboardShortcuts — the app-wide keys and the ⌘/ list (Apple-platform
  plan, session 7, H9). Mounted once in the workspace layout, like Spotlight.

  It installs the one window listener (core/app/composables/useShortcuts.ts)
  and registers the standard set:
    ⌘K  Search             toggles Spotlight (was Spotlight's own listener)
    ⌘N  New…               Spotlight on "new ": the create verbs this person may
                           run. Admins only; for anyone else the key stays the
                           browser's. Chrome keeps ⌘N in a tab, so it mostly
                           reaches the installed app.
    ⌘,  Settings           your account page (appearance, notifications). Not
                           on an org's own domain, where that page is elsewhere.
    ⌘/  Keyboard Shortcuts this list.
  ⌘F stays the browser's find-in-page (decision D3): governing documents are
  long text people search.

  The list is generated from the live rows, so a key cannot exist without
  appearing in it. A sheet's ⌘↩ and Escape belong to the sheet, not the
  registry, and are named in the list's footnote.
-->
<script setup lang="ts">
import { groupShortcuts, keyCaps, liveRows, type ShortcutDef } from "#core/shared/shortcuts";

const { user } = useDirectusAuth();
const spotlight = useSpotlight();
const sheet = useShortcutsSheet();
const createVerbs = useCreateVerbs();
const onCustomDomainHost = useState<boolean>("isCustomDomain", () => false);

let uninstall: (() => void) | undefined;
onMounted(() => (uninstall = installShortcutListener()));
onBeforeUnmount(() => uninstall?.());

useShortcuts([
  {
    id: "search",
    key: "k",
    mod: true,
    label: "Search",
    group: "Go",
    run: () => {
      sheet.close();
      spotlight.toggle();
    },
  },
  {
    id: "new",
    key: "n",
    mod: true,
    label: "New…",
    group: "File",
    when: () => createVerbs.verbs.value.length > 0,
    run: () => {
      sheet.close();
      spotlight.openWith("new ");
    },
  },
  {
    id: "settings",
    key: ",",
    mod: true,
    label: "Settings",
    group: "App",
    when: () => !!user.value && !onCustomDomainHost.value,
    run: () => {
      sheet.close();
      spotlight.close();
      void navigateTo("/account");
    },
  },
  {
    id: "shortcuts",
    key: "/",
    mod: true,
    label: "Keyboard Shortcuts",
    group: "Help",
    run: () => {
      spotlight.close();
      sheet.toggle();
    },
  },
]);

const mac = ref(false);
onMounted(() => (mac.value = isMacPlatform()));

const groups = computed(() => (sheet.isOpen.value ? groupShortcuts(liveRows(registeredShortcuts.value)) : []));
const caps = (row: ShortcutDef) => keyCaps(row, mac.value);
const saveCaps = computed(() => keyCaps({ key: "enter", mod: true }, mac.value));
</script>

<template>
  <AppBottomSheet
    :open="sheet.isOpen.value"
    title="Keyboard Shortcuts"
    :detents="['large']"
    size="sm"
    :confirm-discard="false"
    @update:open="(v: boolean) => (sheet.isOpen.value = v)"
  >
    <div class="shortcuts">
      <section v-for="g in groups" :key="g.group" class="shortcuts__group">
        <h3 class="shortcuts__heading type-label">{{ g.group }}</h3>
        <ul class="shortcuts__rows">
          <li v-for="row in g.rows" :key="row.id" class="shortcuts__row text-sm">
            <span>{{ row.label }}</span>
            <span class="shortcuts__keys" :aria-label="caps(row).join(' ')">
              <kbd v-for="cap in caps(row)" :key="cap" class="shortcuts__cap text-xs">{{ cap }}</kbd>
            </span>
          </li>
        </ul>
      </section>
      <p class="shortcuts__note text-xs">
        In a form, <kbd v-for="cap in saveCaps" :key="cap" class="shortcuts__cap text-xs">{{ cap }}</kbd> saves and
        <kbd class="shortcuts__cap text-xs">Esc</kbd> closes.
      </p>
    </div>
  </AppBottomSheet>
</template>

<style scoped>
.shortcuts {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding-bottom: 0.5rem;
}
.shortcuts__heading {
  margin-bottom: 0.25rem;
  color: var(--theme-text-tertiary);
}
.shortcuts__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-height: var(--target-min);
  color: var(--theme-text-primary);
}
.shortcuts__keys {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}
.shortcuts__cap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.375rem;
  height: 1.375rem;
  padding-inline: 0.375rem;
  border-radius: 0.375rem;
  /* Tinted from the text colour, not a surface token: on the dark sheet
     --theme-bg-secondary is nearly the sheet itself and the caps vanished. */
  background: color-mix(in srgb, var(--theme-text-primary) 9%, transparent);
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--theme-text-primary) 16%, transparent);
  color: var(--theme-text-secondary);
  font-family: inherit;
  font-weight: 600;
}
.shortcuts__note {
  color: var(--theme-text-secondary);
  line-height: 2;
}
</style>
