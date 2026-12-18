<!--
  Public-landing footer, drawn as 1033lenox.com's: short centered columns of
  small capital links, one line of address and phone, then the credit (unless
  the residents section above already gives it) and the copyright. The links are public ones only (publicSiteLinks): Home, the board,
  the community's public pages, then Login. With an optional property-management
  line (when the admin features it).
-->
<template>
  <footer class="landing-section landing-footer t-bg border-t t-border" data-testid="landing-footer">
    <nav class="landing-footer__links" aria-label="Footer">
      <div v-for="(column, i) in columns" :key="i" class="landing-footer__col">
        <NuxtLink
          v-for="link in column"
          :key="link.label"
          :to="link.to"
          exact-active-class="landing-footer__here"
        >
          {{ link.label }}
        </NuxtLink>
      </div>
    </nav>

    <address v-if="contact.length" class="landing-footer__contact">
      <template v-for="c in contact" :key="c.text">
        <a v-if="c.href" :href="c.href">{{ c.text }}</a>
        <span v-else>{{ c.text }}</span>
      </template>
    </address>

    <!-- Property management (opt-in) -->
    <address v-if="pm" class="landing-footer__contact" data-testid="landing-footer-pm">
      <span v-if="pmName">Managed by {{ pmName }}</span>
      <a v-if="pm.phone" :href="`tel:${pm.phone}`">{{ pm.phone }}</a>
      <a v-if="pm.email" :href="`mailto:${pm.email}`">{{ pm.email }}</a>
      <a v-if="pmWebsite" :href="pmWebsite" target="_blank" rel="noopener">Website</a>
    </address>

    <div class="landing-footer__credit">
      <p v-if="credit" class="landing-footer__powered">powered by <strong>HOA Connect</strong></p>
      <p class="landing-footer__copyright">&copy; {{ currentYear }} {{ organization?.legal_name?.trim() || organization?.name }}</p>
      <p class="landing-footer__legal">
        <NuxtLink to="/privacy">Privacy</NuxtLink>
        <NuxtLink to="/terms">Terms</NuxtLink>
      </p>
    </div>
  </footer>
</template>

<script setup>
import { publicSiteLinks } from "#core/shared/landing/public-links";
import { formatPhone } from "#core/shared/phone/numbers";

const props = defineProps({
  organization: { type: Object, required: true },
  slug: { type: String, required: true },
  user: { type: Object, default: null },
  /** Signed in and a member here: the way in is My portal; otherwise Request access. */
  member: { type: Boolean, default: false },
  // Primary management vendor (public fields) when the admin features it; null otherwise.
  pm: { type: Object, default: null },
  /** "powered by HOA Connect": off where the residents section above says it. */
  credit: { type: Boolean, default: true },
});

const currentYear = new Date().getFullYear();

// Two links to a column, then the way in on its own.
const columns = computed(() => {
  const all = publicSiteLinks(props.organization, props.slug, { signedIn: !!props.user, member: props.member });
  const way = all.pop();
  const out = [];
  for (let i = 0; i < all.length; i += 2) out.push(all.slice(i, i + 2));
  out.push([way]);
  return out;
});

const contact = computed(() => {
  const o = props.organization || {};
  // The community's phone line, when it is on and shown, takes the place of `phone` (spec §14.10).
  const line = typeof o.phone_line_number === "string" && o.phone_line_number ? o.phone_line_number : "";
  return [
    { text: o.street_address },
    { text: [o.city, o.state].filter(Boolean).join(", ") },
    { text: o.zip },
    line ? { text: formatPhone(line), href: `tel:${line}` } : { text: o.phone, href: `tel:${o.phone}` },
    { text: o.email, href: `mailto:${o.email}` },
  ].filter((c) => c.text);
});

const pmName = computed(() => props.pm?.company || props.pm?.name || "");

// Tolerate a bare-domain website (add https:// so the link resolves externally).
const pmWebsite = computed(() => {
  const w = props.pm?.website?.trim();
  if (!w) return "";
  return /^https?:\/\//i.test(w) ? w : `https://${w}`;
});
</script>
