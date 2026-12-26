import { reportDisableWithoutReason } from "./disable-reason.mjs";

// Native `<select>` does not match the design system's Select and can zoom iOS under 16 px: use the shared `Select`
// component instead. Turning the rule off takes a written reason (for instance, a native GET form before hydration).

/** @type {import("eslint").Rule.RuleModule} */
export const noNativeSelect = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            nativeSelect: "Use the shadcn Select component instead of a native <select>, or disable with the reason.",
            reason: "Write the reason after `--` when turning off no-native-select.",
        },
    },
    create(context) {
        return {
            Program() {
                reportDisableWithoutReason(context, "no-native-select");
            },
            JSXOpeningElement(node) {
                if (node.name?.type === "JSXIdentifier" && node.name.name === "select") {
                    context.report({ node, messageId: "nativeSelect" });
                }
            },
        };
    },
};
