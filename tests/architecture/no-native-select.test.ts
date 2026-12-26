import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { noNativeSelect } from "../../eslint/no-native-select.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
});
const error = { messageId: "nativeSelect" };

tester.run("no-native-select", noNativeSelect, {
    valid: [
        "<Select items={items} />",
        "// eslint-disable-next-line rule-to-test/no-native-select -- native GET form works before hydration\n<select name='ministryId' />",
    ],
    invalid: [
        { code: "<select name='ministryId' />", errors: [error] },
        { code: "<select value={value} onChange={onChange} />", errors: [error] },
        // Turning the rule off takes a written reason
        {
            code: "// eslint-disable-next-line rule-to-test/no-native-select\n<select name='ministryId' />",
            errors: [{ messageId: "reason" }],
        },
    ],
});
