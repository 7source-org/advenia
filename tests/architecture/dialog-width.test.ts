import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { dialogWidth } from "../../eslint/dialog-width.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("dialog-width", dialogWidth, {
    valid: [
        '<DialogContent className="sm:max-w-lg" />',
        '<DialogContent className="max-sm:max-w-none sm:max-w-3xl" />',
        '<DialogContent className="max-w-none" />',
        '<AlertDialogContent className="sm:max-w-md" />',
        '<div className="max-w-lg" />',
    ],
    invalid: [
        { code: '<DialogContent className="max-w-lg" />', errors: [{ messageId: "bareMaxWidth" }] },
        { code: '<DialogContent className={cn("p-4 max-w-2xl")} />', errors: [{ messageId: "bareMaxWidth" }] },
        { code: '<AlertDialogContent className="max-w-md" />', errors: [{ messageId: "bareMaxWidth" }] },
    ],
});
