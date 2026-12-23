import path from "node:path";
import tsParser from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { serverActionThroughHelper } from "../../eslint/server-action-through-helper.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { parser: tsParser, ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
});
// A real screen's place, so that "./actions" is a real module of Server Actions
const filename = path.resolve("src/app/(app)/users/example.tsx");
const imported = 'import { updateUserAction, inviteUserAction } from "./actions";';
const helper = "const call = useServerAction();";
const component = (body: string) => `${imported} function Example({ id, on }) { ${helper} ${body} }`;

const valid = (code: string) => ({ code, filename });
const refused = (messageId: string) => (code: string) => ({ code, filename, errors: [{ messageId }] });

tester.run("server-action-through-helper", serverActionThroughHelper, {
    valid: [
        component("async function save() { await call(updateUserAction, id); }"),
        component("return <Confirm onConfirm={() => call(updateUserAction, id)} />;"),
        component("async function save() { await call(on ? updateUserAction : inviteUserAction, id); }"),
        `${imported} type Row = Awaited<ReturnType<typeof updateUserAction>>;`,
        'import type { updateUserAction } from "./actions"; type Save = typeof updateUserAction;',
        // Not modules of Server Actions, whatever their names
        'import { UserActions } from "./user-actions"; const screen = <UserActions />;',
        'import { runAction } from "@/lib/action"; runAction(() => 1);',
        // A Server Action that uses another is already on the server
        `"use server"; ${imported} export async function againAction() { return updateUserAction(); }`,
    ].map(valid),
    invalid: [
        ...[
            component("async function save() { await updateUserAction(id); }"),
            component("return <Confirm onConfirm={() => updateUserAction(id)} />;"),
            // Under another name, in an object, as a prop, given to something else
            component("const run = updateUserAction; async function save() { await run(id); }"),
            component("return <Form save={updateUserAction} />;"),
            component("return <form action={updateUserAction} />;"),
            component("const [state, submit] = useActionState(updateUserAction, null);"),
            component("async function save() { await call(id, updateUserAction); }"),
            component("async function save() { await call(updateUserAction ? id : on); }"),
            `${imported} const KINDS = { edit: { submit: updateUserAction } };`,
            `${imported} export { updateUserAction };`,
            'import { updateUserAction as save } from "./actions"; save();',
            // Not named as an action, and through the "@/" path
            'import { setLocaleAction as setLocale } from "@/i18n/actions"; setLocale("en");',
            // Only what the hook gives is the helper
            `${imported} function Example({ call }) { call(updateUserAction); }`,
        ].map(refused("use")),
        ...[
            'import * as actions from "./actions"; actions.updateUserAction();',
            'export { updateUserAction } from "./actions";',
            'export * from "./actions";',
            'async function save() { const { updateUserAction } = await import("./actions"); }',
        ].map(refused("load")),
        refused("inline")('function Page() { async function save() { "use server"; } return save; }'),
    ],
});
