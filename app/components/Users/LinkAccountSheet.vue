<!--
  UsersLinkAccountSheet — link a login to a member record (docs/plan-ux-rollout.md
  W8.5, §2.2 "pick a person"): a sheet with the member at the top, a search by
  email, and the matching accounts as rows; picking one emits `pick`. The page
  owns the link write (`/api/hoa/connect-user-to-member`).

  The search is the page's existing one (the generic items route over
  directus_users, active only, ten at most), run on Search or Enter, never per
  keystroke: Directus reads serialize, so typing must not queue a read a letter.
-->
<script setup lang="ts">
interface Person {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}

const props = defineProps<{
  /** The member record being linked; null closes the sheet's body. */
  member: Person | null;
  /** The link write is running. */
  busy?: boolean;
  /** The page's `@pick`, taken as a prop so the sheet holds until it answers. */
  onPick?: (userId: string) => unknown;
}>();
const saving = useSaving();
const pick = (id: string) => saving.run(id, () => props.onPick?.(id));
const open = defineModel<boolean>("open", { default: false });

const query = ref("");
const searching = ref(false);
const searched = ref("");
const found = ref<Person[]>([]);

// A fresh sheet starts from the member's own email, as the dialog did.
watch(
  () => [open.value, props.member?.id] as const,
  ([isOpen]) => {
    if (!isOpen) return;
    query.value = props.member?.email || "";
    found.value = [];
    searched.value = "";
  },
  { immediate: true }
);

async function search() {
  const q = query.value.trim();
  if (q.length < 3) {
    found.value = [];
    searched.value = "";
    return;
  }
  searching.value = true;
  try {
    const response = await $fetch("/api/directus/items", {
      method: "POST",
      body: {
        collection: "directus_users",
        operation: "list",
        query: {
          fields: ["id", "email", "first_name", "last_name", "status"],
          filter: {
            email: { _contains: q.toLowerCase() },
            status: { _eq: "active" },
          },
          limit: 10,
        },
      },
    });
    found.value = (response as Person[]) || [];
  } catch (error) {
    console.error("Error searching users:", error);
    found.value = [];
  } finally {
    searched.value = q;
    searching.value = false;
  }
}

const fullName = (p: Person) => [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email || "Unnamed account";
</script>

<template>
  <AppBottomSheet
    v-model:open="open"
    title="Link an account"
    :description="member ? `Pick the login that belongs to ${fullName(member)}.` : undefined"
    :confirm-discard="false"
    :persistent="busy"
    :detents="['large']"
  >
    <div v-if="member" :ref="saving.root" class="space-y-4 p-1" data-testid="link-account-sheet">
      <AppGroupedList>
        <AppGroupedRow :title="fullName(member)" :meta="member.email || 'No email on record'" icon="lucide:user" />
      </AppGroupedList>

      <form class="space-y-1.5" role="search" @submit.prevent="search">
        <label for="link-account-search" class="text-sm font-medium t-text">Search accounts by email</label>
        <div class="flex gap-2">
          <AppInput
            id="link-account-search"
            v-model="query"
            type="search"
            enterkeyhint="search"
            placeholder="name@example.com"
            class="flex-1"
            data-testid="link-account-search"
          />
          <AppButton type="submit" variant="outline" class="min-h-11" :disabled="searching" data-testid="link-account-search-go">
            <Icon :name="searching ? 'lucide:loader-2' : 'lucide:search'" class="size-4" :class="{ 'animate-spin': searching }" />
            <span class="sr-only">Search</span>
          </AppButton>
        </div>
        <p class="type-meta">Three letters or more.</p>
      </form>

      <AppGroupedList v-if="found.length" as="ul" aria-label="Matching accounts">
        <li v-for="user in found" :key="user.id">
          <AppGroupedRow
            button
            :title="fullName(user)"
            :meta="saving.is(user.id) ? 'Linking…' : user.email || undefined"
            :disabled="busy"
            data-testid="link-account-pick"
            @click="pick(user.id)"
          />
        </li>
      </AppGroupedList>
      <p v-else-if="searched && !searching" class="type-meta text-center py-4" data-testid="link-account-none">
        No account matches “{{ searched }}”.
      </p>
    </div>
  </AppBottomSheet>
</template>
