<!--
  PaperCheck: screen 2 of the paper wizard. What the paper says, each line a
  sentence with its value, filled in from the paper or empty to type in.
-->
<script setup lang="ts">
import { AMOUNT_PER, AMOUNT_PER_LABELS, RECORD_KIND_LABELS, type AmountPer } from "#core/shared/vendors/history";
import { RENEWAL_LABELS, type Renewal } from "#core/shared/vendors/contract-alerts";
import type { PaperKind, PaperWhen } from "#core/shared/projects/from-paper";
import { foundOn, type PaperWizard, type PaymentRow } from "./paper-wizard";
import { dollars } from "./dollars";

const props = defineProps<{ orgId: string; wizard: PaperWizard; picks: boolean; fixed?: { id: string; label: string } | null }>();

const selectClass = "flex h-[44px] w-full min-w-0 rounded-md border bg-transparent px-3 text-sm sm:h-10";
const w = computed(() => props.wizard);
const contract = computed(() => w.value.valueOf("kind") === "contract");
const whole = (v: string | number) => {
  const s = String(v).trim();
  return s ? Number(s) : null;
};
const count = (key: "renewsMonths" | "noticeByDays" | "noticeFromDays") => {
  const n = w.value.valueOf(key);
  return n === null || Number.isNaN(n) ? "" : String(n);
};
/** "30% of the price, $3,750". */
function share(p: PaymentRow): string | null {
  if (p.percent === null || p.amount !== null) return null;
  const price = w.value.valueOf("price");
  const once = (w.value.valueOf("pricePer") ?? "once") === "once";
  return `${p.percent}% of the price${price && once ? `, ${dollars(Math.round(price * p.percent) / 100)}` : ""}`;
}
const spent = computed(() => Math.round(w.value.spent).toLocaleString("en-US"));
</script>

<template>
  <div class="grid gap-6 text-sm t-text" data-testid="paper-check">
    <div v-if="wizard.notice || wizard.readFrom" class="grid gap-1">
      <p v-if="wizard.notice" role="status" class="text-warning" data-testid="paper-notice">{{ wizard.notice }}</p>
      <p v-else>This is what we read. Check each line, and change any that is wrong.</p>
      <p v-if="wizard.spent" class="type-meta" data-testid="paper-spent">{{ spent }} AI credits used.</p>
    </div>

    <section class="grid gap-4" aria-label="The paper">
      <ProjectsPaperVendor :org-id="orgId" :wizard="wizard" :picks="picks" :fixed="fixed" />
      <div class="grid gap-4 sm:grid-cols-2">
        <ProjectsPaperLine label="It is a" input-id="pw-kind" :note="wizard.noteOf('kind')" :source="wizard.facts.kind">
          <select id="pw-kind" :value="wizard.valueOf('kind') ?? ''" :class="selectClass" data-testid="paper-kind" @change="wizard.setFact('kind', ($event.target as HTMLSelectElement).value as PaperKind | '')">
            <option value="" disabled>Choose one</option>
            <option value="proposal">{{ RECORD_KIND_LABELS.proposal }}: an offer, not agreed yet</option>
            <option value="contract">{{ RECORD_KIND_LABELS.contract }}: agreed and signed</option>
          </select>
        </ProjectsPaperLine>
        <ProjectsPaperLine label="It is for" input-id="pw-title" :note="wizard.noteOf('title')" :source="wizard.facts.title">
          <AppInput id="pw-title" :model-value="wizard.valueOf('title') ?? ''" maxlength="160" placeholder="Roof repair" class="min-h-[44px] sm:min-h-0" data-testid="paper-title" @update:model-value="(v: string | number) => wizard.setFact('title', String(v))" />
        </ProjectsPaperLine>
        <ProjectsPaperLine label="The price is" input-id="pw-price" :note="wizard.noteOf('price')" :source="wizard.facts.price">
          <ProjectsPaperMoney input-id="pw-price" :model-value="wizard.valueOf('price')" data-testid="paper-price" @update:model-value="(v: number | null) => wizard.setFact('price', v)" />
        </ProjectsPaperLine>
        <ProjectsPaperLine label="That is" input-id="pw-per" :note="wizard.valueOf('pricePer') ? wizard.noteOf('pricePer') : null">
          <select id="pw-per" :value="wizard.valueOf('pricePer') ?? 'once'" :class="selectClass" @change="wizard.setFact('pricePer', ($event.target as HTMLSelectElement).value as AmountPer)">
            <option v-for="p in AMOUNT_PER" :key="p" :value="p">{{ AMOUNT_PER_LABELS[p] }}</option>
          </select>
        </ProjectsPaperLine>
      </div>
    </section>

    <section class="grid gap-4 sm:grid-cols-2" aria-label="Dates">
      <ProjectsPaperLine label="It was signed on" :note="wizard.noteOf('signedOn')" :source="wizard.facts.signedOn">
        <DateInput :model-value="wizard.valueOf('signedOn') ?? ''" aria-label="It was signed on" role="group" class="h-[44px] sm:h-10" data-testid="paper-signed" @update:model-value="(v: string) => wizard.setFact('signedOn', v)" />
      </ProjectsPaperLine>
      <ProjectsPaperLine label="Work starts on" :note="wizard.noteOf('startsOn')" :source="wizard.facts.startsOn">
        <ProjectsPaperWhen label="Work starts on" :model-value="wizard.valueOf('startsOn')" :comes-to="wizard.worksOutTo('start')" data-testid="paper-starts" @update:model-value="(v: PaperWhen | null) => wizard.setFact('startsOn', v)" />
      </ProjectsPaperLine>
      <ProjectsPaperLine :label="contract ? 'It ends on' : 'Work ends on'" :note="wizard.noteOf('endsOn')" :source="wizard.facts.endsOn">
        <ProjectsPaperWhen :label="contract ? 'It ends on' : 'Work ends on'" :model-value="wizard.valueOf('endsOn')" :comes-to="wizard.worksOutTo('finish')" data-testid="paper-ends" @update:model-value="(v: PaperWhen | null) => wizard.setFact('endsOn', v)" />
      </ProjectsPaperLine>
      <ProjectsPaperLine v-if="contract" label="When it ends" input-id="pw-renewal" :note="wizard.noteOf('renewal')" :source="wizard.facts.renewal">
        <select
          id="pw-renewal"
          :value="wizard.valueOf('renewal') ?? 'unknown'"
          :class="selectClass"
          data-testid="paper-renewal"
          @change="wizard.setFact('renewal', (($event.target as HTMLSelectElement).value as Renewal) === 'unknown' ? null : (($event.target as HTMLSelectElement).value as 'ends' | 'renews'))"
        >
          <option value="unknown">{{ RENEWAL_LABELS.unknown }}</option>
          <option value="ends">{{ RENEWAL_LABELS.ends }}</option>
          <option value="renews">{{ RENEWAL_LABELS.renews }}</option>
        </select>
      </ProjectsPaperLine>
      <template v-if="contract && wizard.valueOf('renewal') === 'renews'">
        <ProjectsPaperLine label="It renews for this many months" input-id="pw-months" :note="wizard.noteOf('renewsMonths')" :source="wizard.facts.renewsMonths">
          <AppInput id="pw-months" :model-value="count('renewsMonths')" inputmode="numeric" placeholder="12" class="min-h-[44px] sm:min-h-0" data-testid="paper-months" @update:model-value="(v: string | number) => wizard.setFact('renewsMonths', whole(v))" />
        </ProjectsPaperLine>
        <ProjectsPaperLine label="To stop it, tell them this many days before" input-id="pw-by" :note="wizard.noteOf('noticeByDays')" :source="wizard.facts.noticeByDays">
          <AppInput id="pw-by" :model-value="count('noticeByDays')" inputmode="numeric" placeholder="90" class="min-h-[44px] sm:min-h-0" data-testid="paper-notice-by" @update:model-value="(v: string | number) => wizard.setFact('noticeByDays', whole(v))" />
        </ProjectsPaperLine>
        <ProjectsPaperLine label="But no earlier than this many days before" input-id="pw-from" :note="wizard.noteOf('noticeFromDays')" :source="wizard.facts.noticeFromDays">
          <AppInput id="pw-from" :model-value="count('noticeFromDays')" inputmode="numeric" placeholder="Any time" class="min-h-[44px] sm:min-h-0" data-testid="paper-notice-from" @update:model-value="(v: string | number) => wizard.setFact('noticeFromDays', whole(v))" />
        </ProjectsPaperLine>
      </template>
      <ProjectsPaperLine label="The warranty ends on" :note="wizard.noteOf('warrantyEndsOn')" :source="wizard.facts.warrantyEndsOn">
        <ProjectsPaperWhen label="The warranty ends on" :model-value="wizard.valueOf('warrantyEndsOn')" :comes-to="wizard.worksOutTo('warranty')" data-testid="paper-warranty" @update:model-value="(v: PaperWhen | null) => wizard.setFact('warrantyEndsOn', v)" />
      </ProjectsPaperLine>
      <ProjectsPaperLine label="Their insurance ends on" :note="wizard.noteOf('insuranceEndsOn')" :source="wizard.facts.insuranceEndsOn">
        <DateInput :model-value="wizard.valueOf('insuranceEndsOn') ?? ''" aria-label="Their insurance ends on" role="group" class="h-[44px] sm:h-10" @update:model-value="(v: string) => wizard.setFact('insuranceEndsOn', v)" />
      </ProjectsPaperLine>
    </section>

    <section class="grid gap-3" aria-labelledby="pw-payments">
      <h3 id="pw-payments" class="type-card">Payments</h3>
      <p v-if="!wizard.facts.payments.length" class="t-text-muted">{{ wizard.readFrom ? "No payment dates in the paper." : "When each payment is due, such as a deposit on signing." }}</p>
      <ul v-else class="divide-y divide-[var(--theme-border-light)]">
        <li v-for="(p, i) in wizard.facts.payments" :key="p.id" class="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto] sm:items-start" data-testid="paper-payment">
          <AppInput :model-value="p.label ?? ''" maxlength="160" :aria-label="`Payment ${i + 1}: what it is`" placeholder="Deposit" class="min-h-[44px] sm:min-h-0" @update:model-value="(v: string | number) => wizard.setPayment(p.id, { label: String(v) })" />
          <ProjectsPaperMoney :model-value="p.amount" :label="`Payment ${i + 1}: amount`" @update:model-value="(v: number | null) => wizard.setPayment(p.id, { amount: v })" />
          <ProjectsPaperWhen :model-value="p.when" :label="`Payment ${i + 1}: due on`" :comes-to="wizard.worksOutTo('payment', p.id)" @update:model-value="(v: PaperWhen | null) => wizard.setPayment(p.id, { when: v })" />
          <AppButton type="button" size="sm" variant="ghost" class="min-h-[44px] justify-self-start" :aria-label="`Remove payment ${i + 1}`" @click="wizard.removeRow('payments', p.id)">Remove</AppButton>
          <p v-if="share(p) || foundOn(p)" class="type-meta break-words sm:col-span-4">{{ [share(p), foundOn(p)].filter(Boolean).join(". ") }}<template v-if="foundOn(p) && p.words">: “{{ p.words }}”</template></p>
        </li>
      </ul>
      <AppButton type="button" size="sm" variant="outline" class="min-h-[44px] justify-self-start sm:min-h-0" data-testid="paper-add-payment" @click="wizard.addPayment()">Add a Payment</AppButton>
    </section>

    <section class="grid gap-3" aria-labelledby="pw-milestones">
      <h3 id="pw-milestones" class="type-card">Milestones</h3>
      <p v-if="!wizard.facts.milestones.length" class="t-text-muted">{{ wizard.readFrom ? "None in the paper." : "Other days that matter, such as an inspection." }}</p>
      <ul v-else class="divide-y divide-[var(--theme-border-light)]">
        <li v-for="(m, i) in wizard.facts.milestones" :key="m.id" class="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start" data-testid="paper-milestone">
          <AppInput :model-value="m.label" maxlength="160" :aria-label="`Milestone ${i + 1}: what it is`" placeholder="Final inspection" class="min-h-[44px] sm:min-h-0" @update:model-value="(v: string | number) => wizard.setMilestone(m.id, { label: String(v) })" />
          <ProjectsPaperWhen :model-value="m.when" :label="`Milestone ${i + 1}: day`" :comes-to="wizard.worksOutTo('milestone', m.id)" @update:model-value="(v: PaperWhen | null) => wizard.setMilestone(m.id, { when: v })" />
          <AppButton type="button" size="sm" variant="ghost" class="min-h-[44px] justify-self-start" :aria-label="`Remove milestone ${i + 1}`" @click="wizard.removeRow('milestones', m.id)">Remove</AppButton>
          <p v-if="foundOn(m)" class="type-meta break-words sm:col-span-3">{{ foundOn(m) }}<template v-if="m.words">: “{{ m.words }}”</template></p>
        </li>
      </ul>
      <AppButton type="button" size="sm" variant="outline" class="min-h-[44px] justify-self-start sm:min-h-0" data-testid="paper-add-milestone" @click="wizard.addMilestone()">Add a Milestone</AppButton>
    </section>
  </div>
</template>
