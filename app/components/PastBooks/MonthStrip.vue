<!--
  MonthStrip — the upload wizard's twelve months of each year for one account:
  In, Ready, To fix or Missing. A mark and a label say which, never the colour
  alone.
-->
<script setup lang="ts">
const props = defineProps<{ cells: ReadonlyMap<string, "in" | "ready" | "fix" | "missing"> }>();

const STATE = {
  in: { mark: "✓", label: "In", class: "t-text-muted" },
  ready: { mark: "●", label: "Ready", class: "t-text" },
  fix: { mark: "!", label: "To fix", class: "text-warning" },
  missing: { mark: "✕", label: "Missing", class: "text-destructive" },
} as const;
const years = computed(() => [...new Set([...props.cells.keys()].map((m) => m.slice(0, 4)))].sort());
const cellsOf = (year: string) =>
  Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const day = new Date(Date.UTC(Number(year), i, 1));
    const state = props.cells.get(month);
    return {
      month,
      short: day.toLocaleDateString("en-US", { month: "narrow", timeZone: "UTC" }),
      state: state ? STATE[state] : null,
      label: `${day.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}: ${state ? STATE[state].label : "no statement"}`,
    };
  });
</script>

<template>
  <div class="space-y-1" data-testid="month-strip">
    <div v-for="y in years" :key="y" class="flex items-center gap-2">
      <span class="w-10 shrink-0 type-micro t-text-muted tabular-nums">{{ y }}</span>
      <ul class="grid flex-1 grid-cols-12 gap-0.5 text-center type-micro">
        <li v-for="c in cellsOf(y)" :key="c.month" role="img" :aria-label="c.label" :title="c.label" :data-month="c.month" class="rounded border t-border py-0.5">
          <span class="block t-text-muted" aria-hidden="true">{{ c.short }}</span>
          <span class="block" :class="c.state?.class" aria-hidden="true">{{ c.state?.mark ?? "·" }}</span>
        </li>
      </ul>
    </div>
    <p class="type-micro t-text-muted">✓ In · ● Ready · ! To fix · ✕ Missing</p>
  </div>
</template>
