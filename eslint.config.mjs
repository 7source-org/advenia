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
import { noQueryInLoop } from "./eslint/no-query-in-loop.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// eslint-config-next v16 includes a "next/typescript" entry that registers @typescript-eslint
// through the "typescript-eslint" package. To avoid a double-registration conflict, we filter
// that entry out and use @typescript-eslint/eslint-plugin directly.
const nextConfigWithoutTS = nextConfig.filter((c) => !Object.prototype.hasOwnProperty.call(c.plugins ?? {}, "@typescript-eslint"));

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
    // 6. Vitest — unit tests only
    {
        ...vitest.configs.recommended,
        files: ["src/**/*.test.{ts,tsx}"],
    },
    // 7. Playwright — tests/ only
    {
        ...playwright.configs["flat/recommended"],
        files: ["tests/**/*.ts"],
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
        files: ["tests/**/*.ts"],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                project: "./tsconfig.json",
                tsconfigRootDir: __dirname,
            },
        },
        rules: {
            "@typescript-eslint/no-floating-promises": "error",
            "playwright/no-conditional-expect": "off",
            "playwright/no-conditional-in-test": "off",
        },
    },
    // 11. Architecture and conventions — enforced here so they don't depend on anyone reading docs
    {
        files: ["src/**/*.{ts,tsx}"],
        // global-setup runs in the Vitest process, outside the app: it hands the test DATABASE_URL to `prisma migrate`
        ignores: ["src/lib/env.ts", "src/components/ui/**", "src/test/db/global-setup.ts"],
        rules: {
            // server logs go through getLogger() (JSON + requestId)
            "no-console": "error",
            // environment variables are validated in src/lib/env.ts
            "no-restricted-properties": [
                "error",
                { object: "process", property: "env", message: "Use `env` from @/lib/env (validated at startup)." },
            ],
        },
    },
    {
        // services and jobs read and write sets of rows in one statement (CODING_STANDARDS.md, Data)
        files: ["src/features/**/*.ts", "src/lib/**/*.ts"],
        ignores: ["src/**/*.test.ts"],
        plugins: { advenia: { rules: { "no-query-in-loop": noQueryInLoop } } },
        rules: { "advenia/no-query-in-loop": "error" },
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
                    ],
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
                    patterns: [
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
        files: ["src/app/**/*.tsx", "src/components/**/*.tsx"],
        ignores: ["src/components/ui/**", "src/app/global-error.tsx"],
        rules: {
            // UI text comes from messages/*.json (useTranslations / getTranslations)
            "react/jsx-no-literals": ["error", { noStrings: true, ignoreProps: true, allowedStrings: ["·", "…", "—", "/", "|", ":"] }],
            // only semantic theme tokens — fixed colors don't follow the app's theme or dark mode
            "no-restricted-syntax": [
                "error",
                {
                    selector: String.raw`JSXAttribute[name.name="className"] Literal[value=/(^|\s|:)(bg|text|border|ring|fill|stroke|outline|divide|from|via|to|shadow|decoration|accent|caret|placeholder)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)(-\d{2,3})?(\/\d+)?(\s|$)/]`,
                    message: "Use theme tokens (bg-primary, text-muted-foreground...) instead of fixed colors.",
                },
                {
                    selector: String.raw`JSXAttribute[name.name="className"] Literal[value=/\[#[0-9a-fA-F]{3,8}\]/]`,
                    message: "Use theme tokens instead of hex colors.",
                },
            ],
        },
    },
];

export default config;
