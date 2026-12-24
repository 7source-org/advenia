const TRANSLATORS = new Set(["useTranslations", "useFormatter"]);

/**
 * The columns a `<ClientDataTable>` (or `Address`, `Callback`) gets are the same on each render: defined outside the component, or made by `useMemo`. React
 * takes a new `cell` function for another component and mounts every cell again, so the button that opened a dialog no
 * longer exists when it closes. A `useMemo` that depends on a translator is not stable either: each refresh of the page
 * brings the messages again, and a new translator with them.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const stableTableColumns = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            unstable:
                "Define the columns outside the component, or in useMemo in the same component when they depend on props (.claude/rules/ui.md).",
            translator:
                "Columns that depend on `{{name}}` are new after each refresh: let the header or the cell render a component that calls {{hook}}.",
        },
    },
    create(context) {
        const { sourceCode } = context;
        const definitionOf = (identifier) => {
            let scope = sourceCode.getScope(identifier);
            while (scope && !scope.set.has(identifier.name)) scope = scope.upper;
            return scope && { scope, definition: scope.set.get(identifier.name).defs[0] };
        };
        const hookOf = (node) => {
            if (node?.type !== "CallExpression") return undefined;
            return node.callee.type === "MemberExpression" ? node.callee.property.name : node.callee.name;
        };

        function check(node) {
            if (node.type === "ConditionalExpression") return void [node.consequent, node.alternate].forEach(check);
            const found = node.type === "Identifier" && definitionOf(node);
            if (found && (found.scope.type === "module" || found.scope.type === "global")) return;
            const init = found && found.definition?.parent?.kind === "const" && found.definition.node.init;
            if (!init || hookOf(init) !== "useMemo" || init.arguments[1]?.type !== "ArrayExpression")
                return context.report({ node, messageId: "unstable" });
            for (const dependency of init.arguments[1].elements) {
                const hook = dependency?.type === "Identifier" && hookOf(definitionOf(dependency)?.definition?.node.init);
                if (TRANSLATORS.has(hook))
                    context.report({ node: dependency, messageId: "translator", data: { name: dependency.name, hook } });
            }
        }

        return {
            "JSXOpeningElement[name.name=/DataTable$/]"(element) {
                for (const attribute of element.attributes) {
                    // Spread, so nothing says where its columns come from
                    if (attribute.type === "JSXSpreadAttribute") context.report({ node: attribute, messageId: "unstable" });
                    else if (attribute.name.name === "columns") check(attribute.value.expression);
                }
            },
        };
    },
};
