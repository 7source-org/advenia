import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { noTransitionAll } from "../../eslint/no-transition-all.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
});
const error = { messageId: "all" };

tester.run("no-transition-all", noTransitionAll, {
    valid: [
        '<a className="flex transition-colors hover:bg-muted" />',
        '<a className="transition-[color,opacity] duration-100" />',
        'const text = "transition-allowed";',
        "// eslint-disable-next-line rule-to-test/no-transition-all -- every property changes together here\nconst a = 1;",
    ],
    invalid: [
        { code: '<a className="flex transition-all duration-100" />', errors: [error] },
        { code: 'const button = cva("hover:transition-all");', errors: [error] },
        { code: 'cn("p-1", open && "transition-all!");', errors: [error] },
        { code: "<a className={`transition-all ${size}`} />", errors: [error] },
        { code: '<a className="transition-[all]" />', errors: [error] },
        // Turning the rule off takes a written reason
        {
            code: "// eslint-disable-next-line rule-to-test/no-transition-all\nconst a = 1;",
            errors: [{ messageId: "reason" }],
        },
    ],
});
