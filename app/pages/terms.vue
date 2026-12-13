<script setup lang="ts">
/**
 * /terms: the Terms of Service. Public on every host, like /privacy (see that
 * page for why). Linked from the account menu, the public community site's
 * footer and the sign-in page.
 */
definePageMeta({ layout: "auth-blank" });

useHead({ title: "Terms of Service" });
useSeoMeta({ description: "The terms for using HOA Connect, for communities, their managers and their residents." });

const sections = [
  { id: "agreement", label: "The agreement" },
  { id: "accounts", label: "Accounts" },
  { id: "communities", label: "Communities and their administrators" },
  { id: "acceptable", label: "Acceptable use" },
  { id: "content", label: "Your content" },
  { id: "payments", label: "Payments between members and communities" },
  { id: "subscription", label: "Subscriptions and fees" },
  { id: "ai", label: "AI features" },
  { id: "leaving", label: "Leaving and your data" },
  { id: "availability", label: "Availability and changes" },
  { id: "disclaimers", label: "Disclaimers" },
  { id: "liability", label: "Limits on liability" },
  { id: "law", label: "Governing law and disputes" },
  { id: "changes", label: "Changes to these terms" },
  { id: "contact", label: "Contact us" },
];
</script>

<template>
  <LegalDocument
    title="Terms of Service"
    effective="December 3, 2026"
    :sections="sections"
    :other="{ to: '/privacy', label: 'Privacy Policy' }"
  >
    <section id="agreement">
      <h2 class="type-section t-text">1. The agreement</h2>
      <p>
        These terms are an agreement between you and HOA Connect ("we", "us") for using HOA Connect: the web app,
        the installed app, hoaconnect.info and any community site we host. By creating an account or using the
        service, you agree to them. If you accept them for an association or a management company, you confirm
        that you're allowed to bind it, and "you" includes it.
      </p>
      <p>
        Our <NuxtLink to="/privacy">Privacy Policy</NuxtLink> explains how we handle information, and is part of
        these terms.
      </p>
    </section>

    <section id="accounts">
      <h2 class="type-section t-text">2. Accounts</h2>
      <ul>
        <li>You must be at least 18, or the age of majority where you live, to have an account.</li>
        <li>Give accurate information and keep it current.</li>
        <li>
          Keep your password to yourself. You're responsible for what happens under your account. Tell us right
          away if you think someone else has used it.
        </li>
        <li>One person per account. Don't share an account or sign in as someone else.</li>
      </ul>
    </section>

    <section id="communities">
      <h2 class="type-section t-text">3. Communities and their administrators</h2>
      <p>
        Each community on HOA Connect is run by its association. Its administrators (board members, and any
        manager the association appoints) decide who joins, what each role can see and do, what is published,
        and how dues and fees are set. They are responsible for:
      </p>
      <ul>
        <li>having the authority to collect and use the members' information they put in HOA Connect;</li>
        <li>following their governing documents and the laws that apply to their association;</li>
        <li>the accuracy of charges, balances, notices, votes and records they create;</li>
        <li>removing people who should no longer have access.</li>
      </ul>
      <p>
        HOA Connect provides the tools. We aren't a party to the association's decisions, and we don't give legal,
        accounting or management advice.
      </p>
    </section>

    <section id="acceptable">
      <h2 class="type-section t-text">4. Acceptable use</h2>
      <p>Don't use HOA Connect to:</p>
      <ul>
        <li>harass, threaten or discriminate against anyone, including neighbors, staff or board members;</li>
        <li>post anything unlawful, or anything you don't have the right to share;</li>
        <li>send spam, or message people outside the purposes of the community;</li>
        <li>reach records your role doesn't allow, or probe, overload or break the service;</li>
        <li>copy, scrape or resell the service, or use it to build a competing one;</li>
        <li>upload malware, or impersonate a person or the association.</li>
      </ul>
      <p>
        A community's administrators can moderate and restrict members under its own rules. We may remove
        content or suspend accounts that break these terms or put others at risk.
      </p>
    </section>

    <section id="content">
      <h2 class="type-section t-text">5. Your content</h2>
      <p>
        You and your community keep ownership of what you put in HOA Connect: documents, photos, messages and
        records. You give us permission to store, copy, display and process it only as needed to run the
        service for you and your community, including sending it to the providers named in our Privacy Policy.
      </p>
      <p>
        What you post in a community is seen by the people your community lets see it. Some records, such as
        payments and the Ledger, are kept as the community's history even after you leave.
      </p>
    </section>

    <section id="payments">
      <h2 class="type-section t-text">6. Payments between members and communities</h2>
      <p>
        When you pay dues or fees in HOA Connect, you're paying your association. Stripe processes the payment
        and pays the association. You also agree to
        <a href="https://stripe.com/legal" target="_blank" rel="noopener noreferrer">Stripe's terms</a> for that
        payment. A processing fee may be added, and the amount is shown before you pay.
      </p>
      <p>
        Questions about what you owe, a late fee or a refund are between you and your association. Its
        administrators can issue credits and waivers in HOA Connect. If a payment fails or is reversed, the
        charge stays owed to the association.
      </p>
    </section>

    <section id="subscription">
      <h2 class="type-section t-text">7. Subscriptions and fees</h2>
      <p>
        Associations and management companies pay for HOA Connect by subscription, at the price and plan shown
        when they subscribe. Subscriptions renew automatically until cancelled, and fees aren't refundable except
        where the law requires. Extra storage and AI credits beyond a plan's allowance are charged as shown
        before you buy them. If a payment fails, we'll tell the administrators and allow time to fix it before
        limiting the community's access. We'll give notice before we change a price.
      </p>
      <p>Residents and owners don't pay us to use HOA Connect.</p>
    </section>

    <section id="ai">
      <h2 class="type-section t-text">8. AI features</h2>
      <p>
        AI features answer from your community's records and draft text for you to review. They can be wrong or
        incomplete. You're responsible for checking an answer or a draft before relying on it or sending it. It
        isn't legal, financial or professional advice.
      </p>
      <p>
        Questions and answers are stored and may be reviewed by HOA Connect staff to run and improve the service, as
        our <NuxtLink to="/privacy">Privacy Policy</NuxtLink> describes. A community can turn this off in its settings.
      </p>
    </section>

    <section id="leaving">
      <h2 class="type-section t-text">9. Leaving and your data</h2>
      <p>
        A community can stop using HOA Connect at any time, and can export everything it owns first, free, in
        formats other systems can read. We won't hold a community's records over an unpaid bill. You can ask us
        to close your own account at any time.
      </p>
      <p>
        We may suspend or end access for a serious or repeated breach of these terms, or if the law requires it.
        Where we can, we'll give notice and a chance to export. Sections 5, 9, 11, 12 and 13 continue after
        access ends.
      </p>
    </section>

    <section id="availability">
      <h2 class="type-section t-text">10. Availability and changes</h2>
      <p>
        We work to keep HOA Connect running and to fix problems quickly, but it may sometimes be unavailable,
        such as during maintenance or an outage at a provider. We improve the service often. If we remove
        something a community depends on, we'll tell its administrators in advance.
      </p>
    </section>

    <section id="disclaimers">
      <h2 class="type-section t-text">11. Disclaimers</h2>
      <p>
        HOA Connect is provided "as is" and "as available". To the extent the law allows, we disclaim all
        warranties, express or implied, including merchantability, fitness for a particular purpose and
        non-infringement. We don't guarantee that the service will be uninterrupted or error-free, or that
        content others post is accurate.
      </p>
    </section>

    <section id="liability">
      <h2 class="type-section t-text">12. Limits on liability</h2>
      <p>
        To the extent the law allows, we aren't liable for indirect, incidental, special, consequential or
        punitive damages, or for lost profits, revenue or data. Our total liability for any claim about the
        service is limited to the greater of what the claiming party paid us in the 12 months before the claim,
        or $100. Some places don't allow these limits, so they may not all apply to you.
      </p>
    </section>

    <section id="law">
      <h2 class="type-section t-text">13. Governing law and disputes</h2>
      <p>
        These terms are governed by the laws of the State of Florida, without regard to its conflict-of-law
        rules. Any dispute will be brought in the state or federal courts in Miami-Dade County, Florida, unless
        the law where you live gives you the right to bring it there. Before going to court, contact us so we
        can try to resolve it.
      </p>
    </section>

    <section id="changes">
      <h2 class="type-section t-text">14. Changes to these terms</h2>
      <p>
        We may update these terms. We'll change the date at the top, and tell community administrators before a
        significant change takes effect. If you keep using HOA Connect after that, you accept the new terms.
      </p>
    </section>

    <section id="contact">
      <h2 class="type-section t-text">15. Contact us</h2>
      <p>
        Questions about these terms: <a href="mailto:support@hoaconnect.info">support@hoaconnect.info</a>, or
        Help &amp; support in the app.
      </p>
    </section>
  </LegalDocument>
</template>
