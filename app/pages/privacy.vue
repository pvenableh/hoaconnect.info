<script setup lang="ts">
/**
 * /privacy: the Privacy Policy. Public on every host (no auth, no
 * marketing-only middleware): a resident on a community's own domain is owed it
 * as much as a visitor to the apex. Linked from the account menu, the public
 * community site's footer and the sign-in page.
 *
 * Every service named here is one the code calls (Stripe, SendGrid, Anthropic,
 * Voyage AI, Mapbox, OpenWeather, the browser's push service, our host). When
 * one is added or dropped, change this page in the same commit.
 */
definePageMeta({ layout: "auth-blank" });

useHead({ title: "Privacy Policy" });
useSeoMeta({ description: "How HOA Connect collects, uses and protects information about communities and the people in them." });

const sections = [
  { id: "who", label: "Who we are and whose data this is" },
  { id: "collect", label: "What we collect" },
  { id: "use", label: "How we use it" },
  { id: "share", label: "Who sees it" },
  { id: "services", label: "Services that work for us" },
  { id: "ai", label: "AI features" },
  { id: "email", label: "Email and notifications" },
  { id: "cookies", label: "Cookies" },
  { id: "keep", label: "How long we keep it" },
  { id: "choices", label: "Your choices and rights" },
  { id: "security", label: "Security" },
  { id: "children", label: "Children" },
  { id: "changes", label: "Changes to this policy" },
  { id: "contact", label: "Contact us" },
];
</script>

<template>
  <LegalDocument
    title="Privacy Policy"
    effective="December 3, 2026"
    :sections="sections"
    :other="{ to: '/terms', label: 'Terms of Service' }"
  >
    <section id="who">
      <h2 class="type-section t-text">1. Who we are and whose data this is</h2>
      <p>
        HOA Connect ("we", "us") makes software that homeowner and condominium associations use to run their
        community: dues and payments, requests, documents, meetings, votes and messages. This policy explains what
        happens to information in HOA Connect, on hoaconnect.info, on a community's own web address, and in the
        installed app.
      </p>
      <p>
        Most of what's in HOA Connect belongs to a community. The association (its board, or the manager it hires)
        decides who joins, what is recorded and who can see it. For that information we act on the community's
        behalf and follow its instructions. If you have a question about your community's records, such as why
        something is in the directory, start with your board or manager. We'll help them answer it.
      </p>
    </section>

    <section id="collect">
      <h2 class="type-section t-text">2. What we collect</h2>
      <h3 class="type-card t-text">What you or your community give us</h3>
      <ul>
        <li><strong>Account details:</strong> your name, email address, phone number, password and profile photo.</li>
        <li>
          <strong>Your household:</strong> the home or unit you're tied to, whether you own or rent it, and what
          your community asks for, such as the people who live there, vehicles and pets.
        </li>
        <li>
          <strong>What you do in the community:</strong> requests and their photos, comments, messages in channels,
          poll and election votes, meeting RSVPs, acknowledgments and forms you sign, and documents you upload.
        </li>
        <li>
          <strong>Money:</strong> charges, payments, balances and expenses. Card and bank details go straight to
          our payment processor, Stripe. We see the last four digits, the brand and whether a payment succeeded,
          never the full number.
        </li>
        <li><strong>Messages to us:</strong> what you write when you contact support.</li>
      </ul>
      <h3 class="type-card t-text">What we collect as you use it</h3>
      <ul>
        <li>
          <strong>Activity:</strong> sign-ins, the pages and records you open, and changes you make, kept so the
          community has an honest record of who did what and so we can fix problems.
        </li>
        <li><strong>Device details:</strong> your browser, device type, IP address and the time of each request.</li>
        <li>
          <strong>Push notifications:</strong> if you turn them on, the address your browser's push service gives
          us for your device.
        </li>
        <li><strong>Email events:</strong> whether an email we sent was delivered, bounced, opened or clicked.</li>
      </ul>
      <p>
        We don't use advertising trackers or third-party analytics, and we don't track you across other sites.
      </p>
    </section>

    <section id="use">
      <h2 class="type-section t-text">3. How we use it</h2>
      <ul>
        <li>To run your community's portal and show each person what their role allows.</li>
        <li>To bill dues and fees, take payments and keep the community's books.</li>
        <li>To send the email, push notifications and reminders your community or your own settings call for.</li>
        <li>To answer questions with the AI features, when someone in your community uses them (see section 6).</li>
        <li>To keep the service secure, prevent fraud and abuse, and find and fix problems.</li>
        <li>To provide support, and to tell administrators about changes to the service or their account.</li>
        <li>To meet legal obligations, such as tax, accounting and lawful requests.</li>
      </ul>
      <p>We don't sell personal information, and we don't share it with anyone for their own advertising.</p>
    </section>

    <section id="share">
      <h2 class="type-section t-text">4. Who sees it</h2>
      <ul>
        <li>
          <strong>Your community.</strong> The board, the manager and other members see what the community's
          settings and each person's role allow. For example, the directory shows neighbors only what you and
          your community choose to show. Board-only records stay with the board.
        </li>
        <li>
          <strong>The public.</strong> Only what your community publishes on its public site, such as its name,
          address, contact details and the documents and news it marks public.
        </li>
        <li><strong>Services that work for us,</strong> as described in section 5.</li>
        <li>
          <strong>Our support staff,</strong> when you or your community ask for help, or when we need to
          investigate a problem or abuse.
        </li>
        <li>
          <strong>When the law requires it,</strong> or to protect someone's safety, our rights or the service.
          Where we're allowed to, we'll tell the community first.
        </li>
        <li>
          <strong>A new owner of HOA Connect,</strong> if the business is sold or merged. This policy would
          continue to apply to your information.
        </li>
      </ul>
    </section>

    <section id="services">
      <h2 class="type-section t-text">5. Services that work for us</h2>
      <p>
        These companies handle information only to provide their service to us, under agreements that limit them
        to that:
      </p>
      <ul>
        <li><strong>Stripe:</strong> payments, payouts to the community and subscription billing.</li>
        <li><strong>Twilio SendGrid:</strong> sending email and reporting delivery.</li>
        <li><strong>Anthropic:</strong> the AI model behind the assistant, Ask and drafting.</li>
        <li><strong>Voyage AI:</strong> turning documents and records into search indexes so Ask can find them.</li>
        <li><strong>Mapbox:</strong> maps of the community's address.</li>
        <li><strong>OpenWeather:</strong> the weather at the community's address, which only receives that location.</li>
        <li>
          <strong>Push services</strong> run by your browser or phone's maker (such as Apple, Google or Mozilla),
          which carry notifications to your device.
        </li>
        <li><strong>Our hosting and database providers,</strong> which store and serve the service.</li>
      </ul>
      <p>Some of these providers work in the United States. Your information may be processed there.</p>
    </section>

    <section id="ai">
      <h2 class="type-section t-text">6. AI features</h2>
      <p>
        HOA Connect can answer questions from a community's own documents and records, help draft announcements
        and summarize long threads. When you use one of these, the question and the records needed to answer it
        are sent to our AI provider, and the answer comes back to you. Ask answers only from records you're
        already allowed to see, and it names what it used.
      </p>
      <p>
        AI answers can be wrong. Check anything that matters, such as a rule, a deadline or an amount, against the
        document it cites.
      </p>
      <p>
        We store the questions asked of the AI features and the answers given, with the records an answer used,
        and HOA Connect staff may review them to run the service, fix wrong answers and improve it. Email addresses
        and phone numbers are masked in the stored copy. Only the few staff who look after the AI features can open
        them, and each time one is opened we record who opened it and when. Your community's administrators can't
        read them. We keep the text for 12 months and then delete it; we keep the usage counts, such as how many
        questions were asked, without the text. A community can turn this off with "Help improve the assistant" in
        its settings; we then store no question or answer text from that community, only the usage counts.
      </p>
    </section>

    <section id="email">
      <h2 class="type-section t-text">7. Email and notifications</h2>
      <p>
        You can turn off optional email from your community with the unsubscribe link in any message, or choose
        what you get in your profile. Some messages can't be turned off while you have an account, such as
        invitations, password resets, payment receipts and notices your community is required to send. You can turn push
        notifications on or off for each device.
      </p>
    </section>

    <section id="cookies">
      <h2 class="type-section t-text">8. Cookies</h2>
      <p>
        We use a small number of cookies and similar storage, all needed for the service: to keep you signed in,
        to remember which community and view you're using, and to remember settings such as light or dark mode.
        We don't use advertising or cross-site tracking cookies.
      </p>
    </section>

    <section id="keep">
      <h2 class="type-section t-text">9. How long we keep it</h2>
      <p>
        We keep a community's information while it uses HOA Connect, and for as long as the community needs it
        afterwards to hand its records over. A community can export everything it owns at any time, free. After a
        community leaves, we delete its information within a reasonable period unless the law requires us to keep
        it longer.
      </p>
      <p>
        Some records are kept on purpose because a community depends on them: its financial history, and the
        Ledger, the community's permanent record of decisions and money. If you leave a community, your account
        can be closed, but entries that record what happened while you were a member, such as a payment you made
        or a vote that passed, stay in the community's books.
      </p>
      <p>
        Questions and answers from the AI features are kept for 12 months and then deleted (see section 6).
      </p>
    </section>

    <section id="choices">
      <h2 class="type-section t-text">10. Your choices and rights</h2>
      <ul>
        <li>You can see and correct your profile and household details in the app.</li>
        <li>
          You can ask for a copy of your information, ask us to correct or delete it, or object to how it's used.
          Email us, or ask your community, which can often act faster.
        </li>
        <li>
          Depending on where you live, such as California, the European Union or the United Kingdom, the law may
          give you more rights. We'll honor them, and we won't treat you differently for using them.
        </li>
      </ul>
      <p>
        Where we hold information on a community's behalf, we may pass your request to the community, since it
        decides what its records contain. We'll verify a request before acting on it.
      </p>
    </section>

    <section id="security">
      <h2 class="type-section t-text">11. Security</h2>
      <p>
        We protect information with encryption in transit, access limited by role, and records that show who
        changed what. No service can promise perfect security. If something goes wrong that affects your
        information, we'll tell the affected communities and people as the law requires.
      </p>
    </section>

    <section id="children">
      <h2 class="type-section t-text">12. Children</h2>
      <p>
        HOA Connect is for adults who live in or run a community. We don't knowingly collect information from
        children under 13. A household may list children as occupants. That information is the community's
        record, entered by an adult.
      </p>
    </section>

    <section id="changes">
      <h2 class="type-section t-text">13. Changes to this policy</h2>
      <p>
        If we change this policy, we'll update the date at the top. If a change is significant, we'll tell
        community administrators before it takes effect.
      </p>
    </section>

    <section id="contact">
      <h2 class="type-section t-text">14. Contact us</h2>
      <p>
        Questions or requests about privacy: <a href="mailto:support@hoaconnect.info">support@hoaconnect.info</a>.
        You can also reach us from Help &amp; support in the app.
      </p>
    </section>
  </LegalDocument>
</template>
