import { reportDisableWithoutReason } from "./disable-reason.mjs";

// `transition-all` animates whatever changes, layout and transforms included, by accident: name the properties
// (.claude/rules/ui.md). Turning the rule off takes a written reason.

const TRANSITION_ALL = /(^|[\s:!])transition-(all|\[all\])(?=[\s!]|$)/;

/** @type {import("eslint").Rule.RuleModule} */
export const noTransitionAll = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            all: "Name what animates (transition-colors, transition-[color,opacity]...) instead of transition-all, or disable with the reason.",
            reason: "Write the reason after `--` when turning off no-transition-all.",
        },
    },
    create(context) {
        return {
            Program() {
                reportDisableWithoutReason(context, "no-transition-all");
            },
            Literal(node) {
                if (typeof node.value === "string" && TRANSITION_ALL.test(node.value)) context.report({ node, messageId: "all" });
            },
            TemplateElement(node) {
                if (TRANSITION_ALL.test(node.value.raw)) context.report({ node, messageId: "all" });
            },
        };
    },
};
