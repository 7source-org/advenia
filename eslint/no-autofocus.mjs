import { reportDisableWithoutReason } from "./disable-reason.mjs";

// `autoFocus` pulls focus away from where the reader or screen reader expects it (and scrolls on phones): use a dialog's
// `initialFocus` or move focus on an explicit action instead. Turning the rule off takes a written reason.

/** @type {import("eslint").Rule.RuleModule} */
export const noAutofocus = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            autofocus: "Avoid autoFocus (use a dialog's initialFocus or move focus explicitly), or disable with the reason.",
            reason: "Write the reason after `--` when turning off no-autofocus.",
        },
    },
    create(context) {
        return {
            Program() {
                reportDisableWithoutReason(context, "no-autofocus");
            },
            JSXAttribute(node) {
                if (node.name?.name === "autoFocus") context.report({ node, messageId: "autofocus" });
            },
        };
    },
};
