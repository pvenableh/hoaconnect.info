/**
 * Stand-ins for the shared choice controls that draw what a person reads: each
 * item is a tab with its label (and count, when it has one), so a test finds
 * "External site" the way someone would, and a blank stub never hides a
 * renamed or swapped control.
 *
 * Like the real controls: a `tablist` of `tab`s, `aria-selected` on the chosen
 * one, and picking one emits `update:modelValue`. Also `data-value` on the list
 * (the chosen value) and `data-item` on each tab (its value); AppTabLine's tabs
 * keep their real `data-testid="tab-<value>"`.
 */
import { defineComponent, h } from "vue";

type Item = { value: string; label: string; count?: number | string; disabled?: boolean };

const choices = (tag: string, testIds: boolean) =>
  defineComponent({
    inheritAttrs: false,
    props: ["items", "modelValue", "label"],
    emits: ["update:modelValue"],
    setup: (p, { attrs, emit }) => () =>
      h(tag, { ...attrs, role: "tablist", "aria-label": p.label, "data-control": p.label, "data-value": p.modelValue }, ((p.items ?? []) as Item[]).map((i) =>
        h(
          "button",
          {
            type: "button",
            role: "tab",
            "data-item": i.value,
            "data-testid": testIds ? `tab-${i.value}` : undefined,
            "aria-selected": String(i.value === p.modelValue),
            disabled: i.disabled || undefined,
            onClick: () => emit("update:modelValue", i.value),
          },
          i.count ? [i.label, " ", h("span", { class: "count" }, String(i.count))] : i.label,
        ),
      )),
  });

/** AppSegmentedControl, labels drawn. */
export const SegmentedStandIn = choices("div", false);

/** AppTabLine, labels and counts drawn. */
export const TabLineStandIn = choices("nav", true);

/**
 * AppEmptyState, title and description drawn (and any actions slot). Same
 * `data-empty` marker the older blank stubs carried, so a query still finds it.
 */
export const emptyStandIn = (tag = "div") => defineComponent({
  inheritAttrs: false,
  props: ["title", "description", "icon", "variant", "steps", "footnote", "size", "compact"],
  setup: (p, { attrs, slots }) => () =>
    h(tag, { ...attrs, "data-empty": "" }, [
      h("p", { class: "empty-title" }, p.title),
      p.description ? h("p", { class: "empty-description" }, p.description) : null,
      slots.actions?.(),
      slots.default?.(),
    ]),
});

export const EmptyStandIn = emptyStandIn();

/** AppStatusDot: the tone as `data-tone`, the label drawn. */
export const StatusDotStandIn = defineComponent({
  inheritAttrs: false,
  props: ["tone", "label"],
  setup: (p, { attrs }) => () => h("span", { ...attrs, "data-tone": p.tone }, p.label),
});

/** AppPageHeader: the title drawn, then any actions and default slot. */
export const PageHeaderStandIn = defineComponent({
  inheritAttrs: false,
  props: ["title", "eyebrow", "description", "backTo", "backLabel", "primary", "more", "facts", "tabs"],
  setup: (p, { attrs, slots }) => () =>
    h("header", { ...attrs, "data-back": p.backTo }, [
      p.title ? h("h1", p.title) : null,
      p.description ? h("p", p.description) : null,
      slots.actions?.(),
      slots.default?.(),
    ]),
});

/** AppGroupedField: the label and value drawn, as "label: value". */
export const GroupedFieldStandIn = defineComponent({
  inheritAttrs: false,
  props: ["label", "value", "mono", "strong"],
  setup: (p, { attrs, slots }) => () =>
    h("div", { ...attrs, "data-field": p.label, "data-label": p.label }, [
      p.label,
      ": ",
      p.value == null ? "" : String(p.value),
      slots.default?.(),
    ]),
});

/**
 * AppBottomSheet, open only: `data-sheet` marks it, the title is drawn as an
 * h2, the body and the footer follow. The footer sits in a `data-testid` box,
 * so a test finds the actions there rather than by the tag they once had.
 */
export const BottomSheetStandIn = defineComponent({
  inheritAttrs: false,
  props: ["open", "title", "description", "detents", "size", "confirmDiscard", "persistent", "closeButton"],
  emits: ["update:open"],
  setup: (p, { attrs, slots }) => () =>
    p.open
      ? h("section", { ...attrs, class: "sheet", "data-sheet": "", "data-title": p.title }, [
          h("h2", p.title),
          p.description ? h("p", p.description) : null,
          slots.default?.(),
          h("div", { "data-testid": "sheet-footer" }, slots.footer?.()),
        ])
      : null,
});

/** A loading row (WidgetRowSkeleton): a progressbar while it loads. */
export const SkeletonStandIn = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h("div", { ...attrs, role: "progressbar", "aria-busy": "true" }),
});

/**
 * A page's facts line (the count under a title, such as "2 vendors") and its
 * More items: the facts draw as text in `data-facts`; each More item is a link
 * with `data-more-item`, so a test reads the labels and where they go.
 */
export const FactsLineStandIn = defineComponent({
  inheritAttrs: false,
  props: ["facts", "more"],
  setup: (p, { attrs, slots }) => () =>
    h("div", attrs, [
      h("p", { "data-facts": "" }, ((p.facts ?? []) as any[]).map((f) => `${f.value} ${f.noun}`).join(" · ")),
      ((p.more ?? []) as any[]).length
        ? h("ul", { "data-testid": "page-more" }, (p.more as any[]).map((m) => h("li", null, [h("a", { href: m.to, "data-more-item": "" }, m.label)])))
        : null,
      slots.actions?.(),
    ]),
});

/** AppStatusPicker: the dot with its menu open flat, each choice a button. */
export const StatusPickerStandIn = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "options", "noun", "saving", "open"],
  emits: ["update:modelValue", "update:open"],
  setup: (p, { attrs, emit }) => () =>
    h("div", { ...attrs, "data-value": p.modelValue, "data-busy": p.saving ? "" : undefined }, (p.options as any[]).map((o) =>
      h("button", { type: "button", "data-status-option": o.value, onClick: () => emit("update:modelValue", o.value) }, o.action ? `${o.action} (${o.label})` : o.label),
    )),
});
