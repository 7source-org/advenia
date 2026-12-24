import { reportDisableWithoutReason } from "./disable-reason.mjs";
import { fromServerModule } from "./server-modules.mjs";

const isRouter = (node) => node?.type === "CallExpression" && node.callee.name === "useRouter";

/**
 * A Server Action that calls `revalidatePath`, or that writes a cookie, answers with its page already rendered: refreshing it
 * again renders it twice (.claude/rules/ui.md). Lint can't see what the action does, so in a file that imports one any use of
 * the router's `refresh` takes a written reason, such as an action that revalidates nothing.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const refreshWithReason = {
    meta: {
        type: "problem",
        schema: [],
        messages: {
            refresh:
                "A Server Action that revalidates already brings the page back: remove this refresh, or disable the rule saying what no action revalidates.",
            reason: "Write the reason after `--` when turning off refresh-with-reason.",
        },
    },
    create(context) {
        const { sourceCode } = context;
        const callsAction = sourceCode.ast.body.some(
            (node) =>
                node.type === "ImportDeclaration" &&
                node.importKind !== "type" &&
                node.specifiers.some((specifier) => specifier.importKind !== "type") &&
                fromServerModule(node.source, context.filename),
        );
        const isRouterName = (node) => {
            if (node.type !== "Identifier") return false;
            let scope = sourceCode.getScope(node);
            while (scope && !scope.set.has(node.name)) scope = scope.upper;
            return isRouter(scope?.set.get(node.name).defs[0]?.node.init);
        };
        return {
            Program() {
                reportDisableWithoutReason(context, "refresh-with-reason");
            },
            MemberExpression(node) {
                if (!callsAction || (node.property.name ?? node.property.value) !== "refresh") return;
                if (isRouter(node.object) || isRouterName(node.object)) context.report({ node, messageId: "refresh" });
            },
            VariableDeclarator(node) {
                if (!callsAction || node.id.type !== "ObjectPattern") return;
                if (!isRouter(node.init) && !(node.init && isRouterName(node.init))) return;
                for (const property of node.id.properties) {
                    if (property.key?.name === "refresh") context.report({ node: property, messageId: "refresh" });
                }
            },
        };
    },
};
