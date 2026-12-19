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
