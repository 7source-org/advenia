/**
 * A Prisma call (`tx.model.op(...)`, `db.$queryRaw\`…\``) or a helper taking `tx`/`db` (`await helper(tx, ...)`)
 * awaited in a loop of the same function runs once per item: CODING_STANDARDS.md's "no queries inside loops".
 * The same call inside the callback of `Promise.all(items.map(...))` (or `allSettled`, `flatMap`) is the same N+1, run
 * concurrently. Pagination, bounded batches and per-item isolation disable it with their reason.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noQueryInLoop = {
    meta: {
        type: "problem",
        messages: {
            query: "A query or DB helper awaited inside a loop runs once per item (N+1): read or write the set in one statement, or disable this line with the reason rows go one at a time.",
        },
    },
    create(context) {
        const isClient = (node) => node?.type === "Identifier" && (node.name === "tx" || node.name === "db");
        const isQuery = (node) =>
            (node.type === "CallExpression" &&
                ((node.callee.type === "MemberExpression" &&
                    (isClient(node.callee.object) ||
                        (node.callee.object.type === "MemberExpression" && isClient(node.callee.object.object)))) ||
                    node.arguments.some(isClient))) ||
            (node.type === "TaggedTemplateExpression" && node.tag.type === "MemberExpression" && isClient(node.tag.object));
        // The part of each loop that runs once per iteration
        const repeated = {
            ForStatement: (loop, child) => child === loop.body || child === loop.test || child === loop.update,
            ForOfStatement: (loop, child) => child === loop.body,
            ForInStatement: (loop, child) => child === loop.body,
            WhileStatement: () => true,
            DoWhileStatement: () => true,
        };
        const isPromiseAll = (node) =>
            node.callee.type === "MemberExpression" &&
            node.callee.object.type === "Identifier" &&
            node.callee.object.name === "Promise" &&
            ["all", "allSettled"].includes(node.callee.property.name);
        const isMapCall = (node) =>
            node?.type === "CallExpression" &&
            node.callee.type === "MemberExpression" &&
            ["map", "flatMap"].includes(node.callee.property.name) &&
            node.arguments[0]?.type.includes("Function");
        return {
            CallExpression(node) {
                if (!isQuery(node)) return;
                const ancestors = context.sourceCode.getAncestors(node).reverse();
                // The nearest function must be the callback of `items.map(...)` given to `Promise.all`
                const index = ancestors.findIndex((ancestor) => ancestor.type.includes("Function"));
                const [callback, map, all] = ancestors.slice(index, index + 3);
                if (index >= 0 && isMapCall(map) && map.arguments[0] === callback && all?.type === "CallExpression" && isPromiseAll(all)) {
                    context.report({ node, messageId: "query" });
                }
            },
            AwaitExpression(node) {
                if (!isQuery(node.argument)) return;
                let child = node;
                for (const ancestor of context.sourceCode.getAncestors(node).reverse()) {
                    if (ancestor.type.includes("Function")) return;
                    if (repeated[ancestor.type]?.(ancestor, child)) return context.report({ node, messageId: "query" });
                    child = ancestor;
                }
            },
        };
    },
};
