import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import { fixupConfigRules } from "@eslint/compat";
import playwright from "eslint-plugin-playwright";
import react from "eslint-plugin-react";
import vitest from "@vitest/eslint-plugin";
import nextConfig from "eslint-config-next";
import prettier from "eslint-config-prettier";
import globals from "globals";
import { authErrorThroughHelper } from "./eslint/auth-error-through-helper.mjs";
import { dialogWidth } from "./eslint/dialog-width.mjs";
import { noAutofocus } from "./eslint/no-autofocus.mjs";
import { noNativeSelect } from "./eslint/no-native-select.mjs";
import { noQueryInLoop } from "./eslint/no-query-in-loop.mjs";
import { noTransitionAll } from "./eslint/no-transition-all.mjs";
import { refreshWithReason } from "./eslint/refresh-with-reason.mjs";
import { serverActionThroughHelper } from "./eslint/server-action-through-helper.mjs";
import { stableTableColumns } from "./eslint/stable-table-columns.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// eslint-config-next v16 includes a "next/typescript" entry that registers @typescript-eslint
// through the "typescript-eslint" package. To avoid a double-registration conflict, we filter
// that entry out and use @typescript-eslint/eslint-plugin directly.
const nextConfigWithoutTS = nextConfig.filter((c) => !Object.prototype.hasOwnProperty.call(c.plugins ?? {}, "@typescript-eslint"));

// Dates people read go through next-intl's formatter in their time zone (.claude/rules/i18n.md): ISO slices, a "Z"
// glued on and toLocale*String show UTC or the browser's zone instead. Time zone conversion lives in zoned-time.ts.
const noRawDates = [
    {
        selector:
            'CallExpression[callee.property.name=/^(slice|substring|substr|split)$/][callee.object.callee.property.name="toISOString"]',
        message: "Format dates with useFormatter/getFormatter in the person's time zone, not by slicing an ISO string.",
    },
    {
        selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]",
        message: "Format dates and numbers with useFormatter/getFormatter (the person's language and time zone).",
    },
    {
        selector: 'BinaryExpression[operator="+"][right.value=/^(:00)?Z$/]',
        message: 'Appending "Z" reads a typed time as UTC: convert it with src/components/assistant/zoned-time.ts.',
    },
];

// How the browser learns that Advenia was updated is Next.js's to change: one module knows it, and turns it into a refusal
const unstableUpdateCheck = {
    name: "next/navigation",
    importNames: ["unstable_isUnrecognizedActionError"],
    message: "Call the Server Action through useServerAction (src/hooks/use-server-action.ts), which already handles it.",
};

// Its default cache is shared by everyone who signs in on the tab: one module gives each person their own
const swrImport = {
    group: ["swr", "swr/*"],
    message: "Read through usePrivateRead (src/hooks/use-private-read.tsx), which keeps each person's and each Church's data apart.",
};

// Every Base UI primitive has its own subpath: importing from the package root pulls the barrel
const baseUiRootImport = {
    name: "@base-ui/react",
    message: "Import from a component subpath (e.g. @base-ui/react/combobox) instead of the package root.",
};

// Only the shared Slide component uses React's ViewTransition, so transitions stay limited to the agreed moves
const noViewTransition = [
    {
        selector: 'ImportDeclaration[source.value="react"] ImportSpecifier[imported.name="ViewTransition"]',
        message: "Use Slide from src/components/slide.tsx instead of importing ViewTransition directly.",
    },
    {
        selector: 'JSXOpeningElement[name.name="ViewTransition"]',
        message: "Use Slide from src/components/slide.tsx instead of rendering <ViewTransition> directly.",
    },
    {
        selector: 'JSXOpeningElement[name.property.name="ViewTransition"]',
        message: "Use Slide from src/components/slide.tsx instead of rendering <ViewTransition> directly.",
    },
    {
        selector: 'MemberExpression[property.name="ViewTransition"]',
        message: "Use Slide from src/components/slide.tsx instead of referencing ViewTransition directly.",
    },
];

// Text in the attributes people see or hear; react/jsx-no-literals reads only what is between the tags. An address to
// follow as an example ("https://") is not text.
const TEXT_ATTRIBUTES = "/^(aria-(label|description|roledescription|valuetext|placeholder)|title|alt|placeholder)$/";
const noFixedAttributeText = [
    `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > Literal[value=/^(?!https:).*\\p{L}/u]`,
    `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > JSXExpressionContainer > Literal[value=/^(?!https:).*\\p{L}/u]`,
    `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/^(?!https:).*\\p{L}/u]`,
    `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > JSXExpressionContainer > TemplateLiteral > TemplateElement[value.raw=/\\p{L}/u]`,
].map((selector) => ({ selector, message: "Take the text from messages/*.json (useTranslations / getTranslations)." }));

const noFixedText = ["error", { noStrings: true, ignoreProps: true, allowedStrings: ["·", "…", "—", "/", "|", ":"] }];

const noDirectRoleChecks = [
    {
        selector: "MemberExpression[object.name='actor'][property.name='role']",
        message: "Check permissions with authorize() or can() from @/lib/auth instead of checking actor.role.",
    },
    {
        selector: "MemberExpression[object.property.name='actor'][property.name='role']",
        message: "Check permissions with authorize() or can() from @/lib/auth instead of checking actor.role.",
    },
    {
        selector: "CallExpression[callee.property.name='includes'][callee.object.property.name=/^(churchRoles|ministryRoles)$/]",
        message: "Check permissions with authorize() or can() from @/lib/auth instead of checking role names.",
    },
    {
        selector: "CallExpression[callee.property.name='includes'][callee.object.name=/^(churchRoles|ministryRoles)$/]",
        message: "Check permissions with authorize() or can() from @/lib/auth instead of checking role names.",
    },
];

// One object for every block below: ESLint refuses two plugins with the same name on a file
const advenia = {
    rules: {
        "auth-error-through-helper": authErrorThroughHelper,
        "dialog-width": dialogWidth,
        "no-autofocus": noAutofocus,
        "no-native-select": noNativeSelect,
        "no-query-in-loop": noQueryInLoop,
        "no-transition-all": noTransitionAll,
        "refresh-with-reason": refreshWithReason,
        "server-action-through-helper": serverActionThroughHelper,
        "stable-table-columns": stableTableColumns,
    },
};

/** @type {import("eslint").Linter.Config[]} */
const config = [
    // 1. Ignore generated folders
    {
        // .agents/skills (linked from .claude/skills): installed by `npx skills`, byte-identical with upstream (.agents/skills/README.md)
        ignores: [
            "**/node_modules/",
            "**/.next/",
            "**/out/",
            "coverage/",
            "playwright-report/",
            "tests/e2e/test-results/",
            ".agents/skills/",
            ".claude/skills/",
            // Other checkouts of this repository, left by agents
            ".claude/worktrees/",
        ],
    },
    // 2. Base ESLint recommended
    js.configs.recommended,
    // 3. Next.js flat config (without the next/typescript entry — filtered above)
    //    Registers: react, react-hooks, @next/next, import, jsx-a11y
    //    fixupConfigRules: eslint-plugin-react/import/jsx-a11y still use context.getFilename()
    //    (removed in ESLint 10) — @eslint/compat restores it with a compatibility shim.
    ...fixupConfigRules(nextConfigWithoutTS),
    // 4. React recommended (extra rules beyond next/core-web-vitals)
    ...fixupConfigRules([react.configs.flat.recommended]),
    // 5. TypeScript — single source of the @typescript-eslint plugin
    ...tsPlugin.configs["flat/recommended"],
    // 6. Vitest — co-located and shared test suites
    {
        ...vitest.configs.recommended,
        files: ["src/**/*.test.{ts,tsx}", "tests/architecture/**/*.test.ts", "tests/db/**/*.db.test.ts"],
    },
    // 7. Playwright — end-to-end tests
    {
        ...playwright.configs["flat/recommended"],
        files: ["tests/e2e/**/*.ts"],
    },
    // 8. Prettier — disables conflicting formatting rules (must come before the overrides)
    { rules: prettier.rules },
    // 9. Project overrides
    {
        languageOptions: {
            globals: {
                ...globals.browser,
                ...globals.node,
            },
            parser: tsParser,
            ecmaVersion: "latest",
            sourceType: "module",
            parserOptions: {
                ecmaFeatures: {
                    jsx: true,
                },
            },
        },

        settings: {
            react: {
                version: "detect",
            },
        },

        rules: {
            "@next/next/no-img-element": "warn",
            "@next/next/no-html-link-for-pages": "off", // only applies to the Pages Router; this project uses the App Router
            "@typescript-eslint/no-empty-object-type": "off",

            "@typescript-eslint/no-unused-vars": [
                "warn",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                },
            ],

            "no-undef": "off", // TypeScript handles undefined variables via tsc
            "react/jsx-uses-react": "off",
            "react/react-in-jsx-scope": "off",
            "react/prop-types": "off",
            eqeqeq: ["warn", "always", { null: "ignore" }],
            "no-const-assign": "error",
            "no-duplicate-imports": "error",
            "no-useless-escape": "error",
        },
    },
    // 10. E2E tests — strict TypeScript + Playwright overrides
    {
        files: ["tests/e2e/**/*.ts"],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                project: "./tsconfig.json",
                tsconfigRootDir: __dirname,
            },
        },
        rules: {
            "@typescript-eslint/no-floating-promises": "error",
            // these scan the page and assert inside
            "playwright/expect-expect": ["warn", { assertFunctionNames: ["expectAccessible", "expectPagesAccessible", "expectReachable"] }],
            "playwright/no-conditional-expect": "off",
            "playwright/no-conditional-in-test": "off",
            // styling and structure change without the behavior changing (.claude/rules/testing.md, Locators)
            "no-restricted-syntax": [
                "error",
                {
                    selector: String.raw`CallExpression[callee.property.name="locator"] > Literal.arguments[value=/^[^\[]*\.[a-z_-]|\]\.[a-z_-]|:nth-|^(xpath=|\.\.|\x2F\x2F)/i]`,
                    message: "Locate by role, label or text, not by CSS class, position or XPath (.claude/rules/testing.md).",
                },
            ],
        },
    },
    {
        // every accessibility scan waits for a still page and lists the failing elements (tests/e2e/setup/axe.ts)
        files: ["tests/e2e/**/*.ts"],
        ignores: ["tests/e2e/setup/axe.ts"],
        rules: {
            "no-restricted-imports": [
                "error",
                { paths: [{ name: "@axe-core/playwright", message: "Use expectAccessible from tests/e2e/setup/axe.ts." }] },
            ],
        },
    },
    // 11. Architecture and conventions — enforced here so they don't depend on anyone reading docs
    {
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/lib/env.ts", "src/components/ui/**"],
        rules: {
            // server logs go through getLogger() (JSON + requestId)
            "no-console": "error",
            // a defaulted parameter before a required one can never use its default
            "default-param-last": "error",
            // environment variables are validated in src/lib/env.ts; copying goes through src/hooks/use-copy.ts
            "no-restricted-properties": [
                "error",
                { object: "process", property: "env", message: "Use `env` from @/lib/env (validated at startup)." },
                {
                    object: "navigator",
                    property: "clipboard",
                    message: "Copy through useCopy or copyFormats (src/hooks/use-copy.ts), which handles failures and plain HTTP.",
                },
            ],
        },
    },
    {
        // only src/hooks/use-copy.ts (and tests) may touch navigator.clipboard directly
        files: ["src/hooks/use-copy.ts", "src/**/*.test.{ts,tsx}"],
        rules: {
            "no-restricted-properties": [
                "error",
                { object: "process", property: "env", message: "Use `env` from @/lib/env (validated at startup)." },
            ],
        },
    },
    {
        // UI primitives must not bypass useCopy either
        files: ["src/components/ui/**"],
        rules: {
            "no-restricted-properties": [
                "error",
                {
                    object: "navigator",
                    property: "clipboard",
                    message: "Copy through useCopy or copyFormats (src/hooks/use-copy.ts), which handles failures and plain HTTP.",
                },
            ],
        },
    },
    {
        // authorization goes through authorize()/can() with permissions from permissions.ts — never direct role checks
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/lib/auth/permissions.ts", "src/lib/auth/index.ts", "src/**/*.test.{ts,tsx}", "src/components/slide.tsx"],
        rules: {
            "no-restricted-syntax": ["error", ...noDirectRoleChecks, ...noViewTransition],
        },
    },
    {
        // Server Actions end in `Action`, so a page reads which calls cross to the server (src/app/**/actions.ts)
        files: ["src/app/**/actions.ts"],
        rules: {
            "no-restricted-syntax": [
                "error",
                ...noDirectRoleChecks,
                {
                    selector: "ExportNamedDeclaration > FunctionDeclaration[id.name!=/Action$/]",
                    message: "Name exported Server Actions with the `Action` suffix (e.g. updateChurchAction).",
                },
                {
                    selector:
                        "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name!=/Action$/][init.type=/FunctionExpression$/]",
                    message: "Name exported Server Actions with the `Action` suffix (e.g. updateChurchAction).",
                },
            ],
        },
    },
    {
        // services and jobs read and write sets of rows in one statement (CODING_STANDARDS.md, Data)
        files: ["src/features/**/*.ts", "src/lib/**/*.ts"],
        ignores: ["src/**/*.test.ts"],
        plugins: { advenia },
        rules: { "advenia/no-query-in-loop": "error" },
    },
    {
        // the browser calls Server Actions through useServerAction, which survives a lost connection, renders the page only once after
        // them, and never shows what Better Auth writes in English (.claude/rules/ui.md)
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/**/*.test.{ts,tsx}"],
        plugins: { advenia },
        rules: {
            "advenia/server-action-through-helper": "error",
            "advenia/refresh-with-reason": "error",
            "advenia/auth-error-through-helper": "error",
        },
    },
    {
        files: ["src/**/*.{ts,tsx}"],
        ignores: ["src/hooks/use-server-action.ts", "src/app/**", "src/components/**", "src/features/**"],
        rules: { "no-restricted-imports": ["error", { paths: [unstableUpdateCheck, baseUiRootImport], patterns: [swrImport] }] },
    },
    {
        files: ["src/hooks/use-private-read.tsx", "src/hooks/use-private-pages.ts"],
        rules: { "no-restricted-imports": ["error", { paths: [unstableUpdateCheck, baseUiRootImport] }] },
    },
    {
        // what moves is named, in the shared UI primitives too (.claude/rules/ui.md)
        files: ["src/**/*.{ts,tsx}"],
        plugins: { advenia },
        rules: { "advenia/no-transition-all": "error" },
    },
    {
        // autoFocus pulls focus away from where the reader expects it; uses that stay carry a written reason
        files: ["src/**/*.tsx"],
        plugins: { advenia },
        rules: { "advenia/no-autofocus": "error", "advenia/dialog-width": "error", "advenia/no-native-select": "error" },
    },
    {
        // the cells of a table, and the focus on their buttons, outlive a render (.claude/rules/ui.md)
        files: ["src/**/*.tsx"],
        ignores: ["src/**/*.test.tsx"],
        plugins: { advenia },
        rules: { "advenia/stable-table-columns": "error" },
    },
    {
        // pages, actions, routes and components never touch the database — they call a service
        files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
        ignores: ["src/app/api/health/**"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    paths: [
                        {
                            name: "@/lib/db",
                            message: "API-first: call a service in src/features/<feature>/service.ts instead.",
                        },
                        unstableUpdateCheck,
                        baseUiRootImport,
                    ],
                    patterns: [swrImport],
                },
            ],
        },
    },
    {
        // services are framework-agnostic (callable from actions, routes, jobs and scripts)
        files: ["src/features/**/*.{ts,tsx}"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    paths: [baseUiRootImport],
                    patterns: [
                        swrImport,
                        {
                            regex: "^(?:ai(?:/|$)|@ai-sdk/)",
                            message: "Use the assistant gateway. Only the AI transport adapter imports the SDK.",
                        },
                        {
                            group: ["next", "next/*", "react", "react-dom"],
                            message: "Services can't use Next.js/React: revalidatePath/redirect belong in the Server Action.",
                        },
                    ],
                },
            ],
        },
    },
    {
        // Client helpers beside the screens follow the same date rule as the screens (see the next block)
        files: ["src/components/**/*.ts"],
        ignores: ["src/components/ui/**", "src/components/assistant/zoned-time.ts", "src/**/*.test.ts"],
        rules: { "no-restricted-syntax": ["error", ...noDirectRoleChecks, ...noRawDates] },
    },
    {
        files: ["src/app/**/*.tsx", "src/components/**/*.tsx"],
        ignores: ["src/components/ui/**", "src/app/global-error.tsx", "src/components/slide.tsx"],
        rules: {
            // UI text comes from messages/*.json (useTranslations / getTranslations)
            "react/jsx-no-literals": noFixedText,
            // only semantic theme tokens — fixed colors don't follow the app's theme or dark mode
            "no-restricted-syntax": [
                "error",
                ...noDirectRoleChecks,
                ...noRawDates,
                ...noFixedAttributeText,
                ...noViewTransition,
                {
                    selector: String.raw`JSXAttribute[name.name="className"] Literal[value=/(^|\s|:)(bg|text|border|ring|fill|stroke|outline|divide|from|via|to|shadow|decoration|accent|caret|placeholder)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)(-\d{2,3})?(\/\d+)?(\s|$)/]`,
                    message: "Use theme tokens (bg-primary, text-muted-foreground...) instead of fixed colors.",
                },
                {
                    selector: String.raw`JSXAttribute[name.name="className"] Literal[value=/\[#[0-9a-fA-F]{3,8}\]/]`,
                    message: "Use theme tokens instead of hex colors.",
                },
                {
                    selector: 'JSXOpeningElement[name.name="Button"] JSXAttribute[name.name="render"] JSXOpeningElement[name.name="Link"]',
                    message:
                        "Links that look like buttons must be <Link className={buttonVariants(...)}> (never <Button render={<Link />}>).",
                },
            ],
        },
    },
    {
        // the shared UI primitives speak the person's language too; shadcn writes them with English text and fixed overlays
        files: ["src/components/ui/**/*.tsx"],
        rules: {
            "react/jsx-no-literals": noFixedText,
            "no-restricted-syntax": ["error", ...noDirectRoleChecks, ...noFixedAttributeText, ...noViewTransition],
        },
    },
];

export default config;
