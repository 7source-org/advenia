import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { noAutofocus } from "../../eslint/no-autofocus.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
});
const error = { messageId: "autofocus" };

tester.run("no-autofocus", noAutofocus, {
    valid: [
        "<input type='text' />",
        "<DialogContent initialFocus={inputRef} />",
        "// eslint-disable-next-line rule-to-test/no-autofocus -- single field mounted in place of the button just pressed\n<input autoFocus />",
    ],
    invalid: [
        { code: "<input autoFocus />", errors: [error] },
        { code: "<Input autoFocus={shouldFocus} />", errors: [error] },
        // Turning the rule off takes a written reason
        {
            code: "// eslint-disable-next-line rule-to-test/no-autofocus\n<input autoFocus />",
            errors: [{ messageId: "reason" }],
        },
    ],
});
