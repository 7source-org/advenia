import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

// Three projects:
//   unit → `npm test`: pure units and components, no infrastructure (part of `npm run check`)
//   db   → `npm run test:db`: service tests (`*.db.test.ts`) against a real Postgres test database
//          (`docker compose up -d`); every test starts from empty tables (tests/db/setup.ts)
//   db-performance → the `performance.db.test.ts` of them, which measure time and memory: part of `npm run test:db`,
//          after the others and one file at a time, so the numbers are the code's and not the other workers'

// The test database derives from the development DATABASE_URL in .env (fresh clones and CI have none: the environment
// or the local default). Only read here, not loaded, so the unit tests never see the .env values.
const dotenv = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};

/** TEST_DATABASE_URL, or DATABASE_URL with `_test` appended to the database name — never the development database
 * itself, since every test empties it. */
function testDatabaseUrl(source: Record<string, string | undefined>) {
    if (source.TEST_DATABASE_URL) return source.TEST_DATABASE_URL;
    const url = new URL(source.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/app");
    url.pathname = `${url.pathname.replace(/^\//, "") || "app"}_test`;
    return url.toString();
}

const DB_TESTS = ["src/**/*.db.test.{ts,tsx}", "tests/db/**/*.db.test.ts"];
const PERFORMANCE_TESTS = ["src/**/performance.db.test.ts"];
const DB_TEST_WORKERS = Math.min(8, Math.max(1, Number(process.env.DB_TEST_WORKERS) || 4));

/** What the projects running service tests share. */
const serviceTests = {
    environment: "node",
    globalSetup: ["./tests/db/global-setup.ts"],
    setupFiles: ["./tests/db/worker-env.ts", "./tests/db/setup.ts"],
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // Full env validation, with test-only values (never the development database)
    env: {
        NODE_ENV: "test",
        DATABASE_URL: testDatabaseUrl({ ...dotenv, ...process.env }),
        DB_TEST_WORKERS: String(DB_TEST_WORKERS),
        DATABASE_POOL_MAX: "5",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_APP_NAME: "Advenia",
        BETTER_AUTH_URL: "http://localhost:3000",
        BETTER_AUTH_SECRET: "service-tests-secret-not-for-real-use-0000",
        AUTH_SIGN_UP_ENABLED: "false",
        AUTH_ADMIN_EMAILS: "",
        STORAGE_S3_BUCKET: "test",
        STORAGE_S3_ACCESS_KEY_ID: "test",
        STORAGE_S3_SECRET_ACCESS_KEY: "test",
        SMTP_HOST: "",
        JOBS_WORKER_ENABLED: "false",
        RATE_LIMIT_ENABLED: "true",
        LOG_LEVEL: "fatal",
        OTEL_EXPORTER_OTLP_ENDPOINT: "",
    },
};

export default defineConfig({
    // Vite 8 resolves the tsconfig aliases (@/*) and transforms JSX natively (oxc),
    // so neither vite-tsconfig-paths nor @vitejs/plugin-react is needed.
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        maxWorkers: DB_TEST_WORKERS,
        projects: [
            {
                extends: true,
                test: {
                    name: "unit",
                    environment: "jsdom",
                    // Modules importing @/lib/env don't require a complete .env in tests (parseEnv is tested separately)
                    env: { SKIP_ENV_VALIDATION: "1" },
                    setupFiles: ["./vitest.setup.ts"],
                    // The longest forms take over 5 s (the default) to fill in on a busy machine or a CI runner
                    testTimeout: 15_000,
                    // E2E tests belong to Playwright (npm run test:e2e)
                    include: ["src/**/*.test.{ts,tsx}", "tests/architecture/**/*.test.ts", "scripts/**/*.test.ts"],
                    exclude: DB_TESTS,
                },
            },
            {
                extends: true,
                test: {
                    name: "db",
                    ...serviceTests,
                    include: DB_TESTS,
                    exclude: PERFORMANCE_TESTS,
                    // Each worker gets its own Postgres database (`<base>` or `<base>_w2..wN`), emptied before each test
                    fileParallelism: true,
                },
            },
            {
                extends: true,
                test: {
                    name: "db-performance",
                    ...serviceTests,
                    include: PERFORMANCE_TESTS,
                    fileParallelism: false,
                    sequence: { groupOrder: 1 },
                },
            },
        ],
        coverage: {
            provider: "v8",
            // Reports go to coverage/ (the CI uploads them): the terminal ends on the test results, not a coverage table
            reporter: ["html", "clover", "json"],
            include: ["src/**/*.{ts,tsx}"],
            // components/ui is generated by shadcn
            exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.d.ts", "src/components/ui/**"],
        },
    },
});
