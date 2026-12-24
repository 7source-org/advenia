const CLIENT = "@/lib/auth/client";
const HOOK = "useAuthRefusal";
/** What an error may be asked for; the rest, its message above all, is the library's English */
const FACTS = ["code", "status"];
const LOGIC = ["IfStatement", "ConditionalExpression", "WhileStatement"];

const nameOf = (member) => (member.computed ? member.property.value : member.property.name);
const importsClient = (node) => node?.type === "ImportExpression" && node.source.value === CLIENT;

/**
 * Better Auth writes its messages in English. The `error` its client answers is only ever tested, read for its `code` or
 * `status`, or given to what `useAuthRefusal()` gives, which says it in the person's language. Any other use is refused:
 * its `message`, a toast, a `FieldError`, a prop, another variable. So English can't reach the screen by another way.
 *
 * It follows the client imported by its name, or loaded on demand by a function that only does that (`user-menu.tsx`).
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const authErrorThroughHelper = {
    meta: {
        type: "problem",
        messages: {
            use: "Better Auth's error is in English: give it whole to useAuthRefusal (src/hooks/use-auth-refusal.ts), or read only its `code` or `status`.",
        },
    },
    create(context) {
        const { sourceCode } = context;

        const definitionOf = (identifier) => {
            let scope = sourceCode.getScope(identifier);
            while (scope && !scope.set.has(identifier.name)) scope = scope.upper;
            const definition = scope?.set.get(identifier.name).defs[0];
            return definition?.name === identifier ? undefined : definition;
        };
        /** The properties a pattern goes through to reach a name: `error` in `{ error }`, none in `result`. */
        const pathTo = (name, pattern) => {
            const path = [];
            for (let node = name; node !== pattern; node = node.parent) {
                if (node.parent.type === "Property") path.unshift(node.parent.key.name ?? node.parent.key.value);
            }
            return path;
        };
        const step = (kind, property) => {
            if (kind === "client") return "client";
            if (kind === "result") return property === "error" ? "error" : undefined;
            return kind === "error" && !FACTS.includes(property) ? "leak" : undefined;
        };
        /** "client", "result" (what its call answers), "error" or "leak" (a part of the error that is not a fact). */
        const kindOf = (node) => {
            switch (node?.type) {
                case "AwaitExpression":
                    return kindOf(node.argument);
                case "ChainExpression":
                case "TSNonNullExpression":
                case "TSAsExpression":
                    return kindOf(node.expression);
                case "ConditionalExpression":
                    return kindOf(node.consequent) ?? kindOf(node.alternate);
                case "MemberExpression":
                    return step(kindOf(node.object), nameOf(node));
                case "ImportExpression":
                    return importsClient(node) ? "client" : undefined;
                case "CallExpression":
                    if (kindOf(node.callee) === "client") return "result";
                    return node.callee.type === "Identifier" && importsClient(definitionOf(node.callee)?.node.init?.body)
                        ? "client"
                        : undefined;
                case "Identifier": {
                    const definition = definitionOf(node);
                    if (definition?.type === "ImportBinding") return definition.parent.source.value === CLIENT ? "client" : undefined;
                    if (definition?.type === "Variable") {
                        const { id, init } = definition.node;
                        return pathTo(definition.name, id).reduce(step, kindOf(init));
                    }
                    if (definition?.type === "Parameter") {
                        // A callback given with the call: `{ onError: ({ error }) => … }`
                        const callback = definition.node;
                        let call = callback.parent;
                        while (call && ["Property", "ObjectExpression"].includes(call.type)) call = call.parent;
                        if (call?.type !== "CallExpression" || kindOf(call.callee) !== "client") return undefined;
                        const parameter = callback.params.find((param) => sourceCode.getText(param).includes(definition.name.name));
                        return pathTo(definition.name, parameter).reduce(step, "result");
                    }
                    return undefined;
                }
                default:
                    return undefined;
            }
        };

        const isAllowed = (error) => {
            let node = error;
            while (["ChainExpression", "TSNonNullExpression"].includes(node.parent.type)) node = node.parent;
            const { parent } = node;
            if (parent.type === "MemberExpression") return parent.object === node && FACTS.includes(nameOf(parent));
            if (parent.type === "CallExpression") {
                const helper = parent.callee.type === "Identifier" ? definitionOf(parent.callee)?.node.init : undefined;
                return parent.arguments.includes(node) && helper?.type === "CallExpression" && helper.callee.name === HOOK;
            }
            if (parent.type === "LogicalExpression") return parent.operator === "&&" && parent.left === node;
            if (parent.type === "BinaryExpression") return /^[!=]==?$/.test(parent.operator);
            return (LOGIC.includes(parent.type) && parent.test === node) || (parent.type === "UnaryExpression" && parent.operator === "!");
        };
        const check = (node) => {
            const kind = kindOf(node);
            if (kind === "leak" ? node.type === "Identifier" : kind === "error" && !isAllowed(node))
                context.report({ node, messageId: "use" });
        };

        return {
            MemberExpression: check,
            Identifier(node) {
                const { parent } = node;
                if (parent.type === "MemberExpression" && parent.property === node && !parent.computed) return;
                if (parent.type === "Property" && parent.parent.type === "ObjectPattern") return;
                if (parent.type === "Property" && parent.key === node && !parent.shorthand) return;
                check(node);
            },
        };
    },
};
