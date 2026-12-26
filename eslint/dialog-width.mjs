// DialogContent and AlertDialogContent set `max-w-[calc(100%-2rem)] sm:max-w-sm`. Passing a bare `max-w-*` (e.g.
// `max-w-lg`) drops the phone margins below 640px and loses to `sm:max-w-sm` at 640px and up. Use a responsive width
// such as `sm:max-w-lg` instead (or `max-w-none` for a full-screen dialog).

const DIALOG_CONTENT = new Set(["DialogContent", "AlertDialogContent"]);
const BARE_MAX_WIDTH = /(?:^|\s)max-w-(?!none(?:\s|$))\S+/;

function stringsIn(node) {
    if (!node) return [];
    if (node.type === "Literal" && typeof node.value === "string") return [node];
    if (node.type === "TemplateLiteral") return node.quasis.map((quasi) => ({ node: quasi, value: quasi.value.raw }));
    if (node.type === "JSXExpressionContainer") return stringsIn(node.expression);
    if (node.type === "CallExpression") return node.arguments.flatMap(stringsIn);
    if (node.type === "ConditionalExpression") return [...stringsIn(node.consequent), ...stringsIn(node.alternate)];
    if (node.type === "LogicalExpression") return [...stringsIn(node.left), ...stringsIn(node.right)];
    if (node.type === "ArrayExpression") return node.elements.flatMap(stringsIn);
    return [];
}

/** @type {import("eslint").Rule.RuleModule} */
export const dialogWidth = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            bareMaxWidth:
                "Use a responsive width on {{element}} (e.g. sm:max-w-lg), never bare max-w-*: it drops the phone margins and loses to sm:max-w-sm.",
        },
    },
    create(context) {
        return {
            JSXOpeningElement(opening) {
                const element = opening.name?.type === "JSXIdentifier" ? opening.name.name : null;
                if (!element || !DIALOG_CONTENT.has(element)) return;
                const classAttr = opening.attributes.find((attr) => attr.type === "JSXAttribute" && attr.name?.name === "className");
                if (!classAttr?.value) return;
                for (const item of stringsIn(classAttr.value)) {
                    const value = "value" in item ? item.value : "";
                    if (typeof value === "string" && BARE_MAX_WIDTH.test(value)) {
                        context.report({ node: item.node ?? item, messageId: "bareMaxWidth", data: { element } });
                    }
                }
            },
        };
    },
};
