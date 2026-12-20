import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { noQueryInLoop } from "../../eslint/no-query-in-loop.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2024, sourceType: "module" } });
const error = { messageId: "query" };

tester.run("no-query-in-loop", noQueryInLoop, {
    valid: [
        // One statement for the set, the iterable read once, a callback that runs elsewhere, other awaits
        "async function f(ids) { await tx.notification.updateMany({ where: { id: { in: ids } } }); }",
        "async function f() { for (const row of await db.church.findMany()) use(row); }",
        "async function f(rows) { for (const row of rows) queue(async () => { await tx.row.update(row); }); }",
        "async function f(rows) { for (const row of rows) await emitEvent(row); }",
        "async function f(ids) { await Promise.all(ids.map((id) => fetchText(id))); }",
        "async function f(ids) { const rows = ids.map((id) => tx.row.findMany({ where: { id } })); }",
    ],
    invalid: [
        { code: "async function f(rows) { for (const row of rows) await tx.notification.update(row); }", errors: [error] },
        { code: "async function f(ids) { for (const id of ids) { const rows = await tx.$queryRaw`SELECT ${id}`; } }", errors: [error] },
        { code: "async function f() { while (true) { const page = await db.church.findMany(); } }", errors: [error] },
        { code: "async function f(n) { for (let i = 0; i < n; i += 1) await db.$executeRaw`SELECT ${i}`; }", errors: [error] },
        { code: "async function f(rows) { for (const row of rows) await writeNotification(tx, row); }", errors: [error] },
        { code: "async function f(entries) { for (const [id, ids] of entries) { await voidSwaps(id, ids, db); } }", errors: [error] },
        { code: "async function f(ids) { await Promise.all(ids.map((id) => db.usage.aggregate({ where: { id } }))); }", errors: [error] },
        {
            code: "async function f(ids) { await Promise.allSettled(ids.map(async (id) => [id, await recipients(tx, id)])); }",
            errors: [error],
        },
    ],
});
