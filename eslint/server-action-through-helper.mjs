import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SOURCE_ROOT = path.resolve(import.meta.dirname, "../src");
const HOOK = "useServerAction";

/** Whether a module (a path without its extension) starts with "use server": everything it exports is a Server Action. */
function isServerModule(base) {
    const file = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((name) => existsSync(name) && statSync(name).isFile());
    // Read at every import, not cached: an editor's lint server outlives the change that adds the directive
    return file !== undefined && /^\s*(?:(?:\/\/.*|\/\*[\s\S]*?\*\/)\s*)*["']use server["']/.test(readFileSync(file, "utf8"));
}

/**
 * A Server Action is only ever the first argument of what `useServerAction()` gives (`call(saveAction, id)`), or one side
 * of a condition there. It is recognised by the module it comes from ("use server"), not by its name, and any other use of
 * it is refused: called directly, kept under another name or in an object, given as a prop, re-exported. So one can't
 * leave the file it is imported in without the helper around it, and there is nothing to follow from file to file.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const serverActionThroughHelper = {
    meta: {
        type: "problem",
        messages: {
            use: "Call the Server Action where it is imported, through useServerAction (src/hooks/use-server-action.ts): `await call(saveAction, id)`. To pass it on, wrap that call in a function.",
            load: "Import each Server Action by its name, from its own module, so that lint can follow it to useServerAction.",
            inline: 'Put the Server Action in an actions.ts that starts with "use server", so that lint can follow it to useServerAction.',
        },
    },
    create(context) {
        const { sourceCode } = context;
        if (sourceCode.ast.body[0]?.directive === "use server") return {};

        const fromServerModule = (source) => {
            if (typeof source?.value !== "string") return false;
            if (source.value.startsWith("@/")) return isServerModule(path.join(SOURCE_ROOT, source.value.slice(2)));
            return source.value.startsWith(".") && isServerModule(path.resolve(path.dirname(context.filename), source.value));
        };
        const isHelper = (callee) => {
            if (callee.type !== "Identifier") return false;
            let scope = sourceCode.getScope(callee);
            while (scope && !scope.set.has(callee.name)) scope = scope.upper;
            const init = scope?.set.get(callee.name).defs[0]?.node.init;
            return init?.type === "CallExpression" && init.callee.name === HOOK;
        };
        const isAllowed = (identifier) => {
            let node = identifier;
            while (node.parent.type === "ConditionalExpression" && node.parent.test !== node) node = node.parent;
            const { parent } = node;
            return (
                parent.type === "TSTypeQuery" ||
                (parent.type === "CallExpression" && parent.arguments[0] === node && isHelper(parent.callee))
            );
        };
        const reload = (node) => {
            if (node.exportKind !== "type" && fromServerModule(node.source)) context.report({ node, messageId: "load" });
        };

        return {
            ImportDeclaration(node) {
                if (node.importKind === "type" || !fromServerModule(node.source)) return;
                for (const specifier of node.specifiers) {
                    if (specifier.type === "ImportNamespaceSpecifier") context.report({ node: specifier, messageId: "load" });
                    else if (specifier.importKind !== "type") {
                        for (const { identifier, isValueReference } of sourceCode.getDeclaredVariables(specifier)[0].references) {
                            if (isValueReference && !isAllowed(identifier)) context.report({ node: identifier, messageId: "use" });
                        }
                    }
                }
            },
            ImportExpression: reload,
            ExportNamedDeclaration: reload,
            ExportAllDeclaration: reload,
            'ExpressionStatement[directive="use server"]': (node) => context.report({ node, messageId: "inline" }),
        };
    },
};
