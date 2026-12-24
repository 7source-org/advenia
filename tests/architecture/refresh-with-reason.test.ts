import path from "node:path";
import tsParser from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { refreshWithReason } from "../../eslint/refresh-with-reason.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { parser: tsParser, ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
});
// A real screen's place, so that "./actions" is a real module of Server Actions
const filename = path.resolve("src/app/(app)/users/example.tsx");
const imported = 'import { updateUserAction } from "./actions";';
const component = (body: string) => `function Example({ list }) { const router = useRouter(); ${body} }`;

const valid = (code: string) => ({ code, filename });
const refused = (messageId: string) => (code: string) => ({ code, filename, errors: [{ messageId }] });

tester.run("refresh-with-reason", refreshWithReason, {
    valid: [
        // No action here: two-factor, a save through the API
        component("router.refresh();"),
        `import type { updateUserAction } from "./actions"; ${component("router.refresh();")}`,
        `import { runAction } from "@/lib/action"; ${component("router.refresh();")}`,
        // Not the router's
        `${imported} ${component("list.refresh();")}`,
        `${imported} ${component('router.replace("/users");')}`,
        `${imported} ${component("\n// eslint-disable-next-line rule-to-test/refresh-with-reason -- the draft's action revalidates nothing\nrouter.refresh();")}`,
    ].map(valid),
    invalid: [
        ...[
            `${imported} ${component("router.refresh();")}`,
            `${imported} ${component("return <List onChanged={() => router.refresh()} />;")}`,
            `${imported} ${component("setTimeout(router.refresh);")}`,
            `${imported} ${component('router["refresh"]();')}`,
            `${imported} function Example() { useRouter().refresh(); }`,
            `${imported} function Example() { const { refresh } = useRouter(); refresh(); }`,
            `${imported} ${component("const { refresh: again } = router; again();")}`,
            `import { setLocaleAction } from "@/i18n/actions"; ${component("router.refresh();")}`,
        ].map(refused("refresh")),
        // Turning the rule off takes a written reason
        ...[`${imported} ${component("\n// eslint-disable-next-line rule-to-test/refresh-with-reason\nrouter.refresh();")}`].map(
            refused("reason"),
        ),
    ],
});
