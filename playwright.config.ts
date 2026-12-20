import { defineConfig, devices } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Loads .env: the tests read SEED_ADMIN_* (the admin account) and E2E_MAILPIT_URL
if (existsSync(".env")) process.loadEnvFile();

// Test-only settings of the server under test (also used by the CI for the production image)
const serverEnv = parseEnv(readFileSync("tests/e2e/server.env", "utf8")) as Record<string, string>;
// E2E_BASE_URL: test a server that is already running (the CI runs the production image) instead of `npm run dev`
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
    /* // Transpiler settings
    build: {
        external: [], // Default: []
    },
    */

    /* // Global expectations.
    expect: {
        timeout: 5000, // Default: 5000ms
        toHaveScreenshot: {
            animations: "disabled", // Default: "disabled"
            caret: "hide", // Default: "hide"
            maxDiffPixelRatio: undefined, // Default: undefined
            maxDiffPixels: undefined, // Default: undefined
            scale: "css", // Default: "css"
            stylePath: [], // Default: []
            threshold: 0.2 // Default: 0.2
            pathTemplate: "{testDir}/snapshots/{testName}{index}{-suffix}", // Default: undefined
        },
        toMatchAriaSnapshot: {
            pathTemplate: "{testDir}/snapshots/{testName}{index}{-suffix}", // Default: undefined
        },
        toMatchSnapshot: {
            maxDiffPixelRatio: undefined, // Default: undefined
            maxDiffPixels: undefined, // Default: undefined
            threshold: 0.2 // Default: 0.2
        },
        toPass: {
            intervals: [], // Default: []
            timeout: 0 // Default: 0 (no timeout)
        },
    },
    */

    // `next dev` compiles each page on first access (several seconds): 5s is not enough.
    expect: {
        timeout: 15000, // Default: 5000ms
    },

    // Fails if `test.only()` or `test.describe.only()` is left in the code.
    forbidOnly: !!process.env.CI, // Default: false

    // Runs all tests in parallel.
    fullyParallel: true, // Default: false

    // Path to the global setup file.
    globalSetup: "./tests/e2e/setup/global-setup.ts", // Default: undefined

    // Path to the global teardown file.
    globalTeardown: "./tests/e2e/setup/global-teardown.ts", // Default: undefined

    // Global timeout for the whole test suite.
    globalTimeout: process.env.CI ? 60 * 60 * 1000 : undefined, // Default: undefined

    // Filter of tests to run.
    // grep: /@smoke/, // Default: undefined

    // Inverted filter of tests to run.
    // grepInvert: undefined, // Default: undefined

    // Ignores snapshots.
    // ignoreSnapshots: false, // Default: false

    // Maximum failures before stopping the run.
    maxFailures: process.env.CI ? 10 : 0, // Default: 0

    // Metadata added to test reports.
    // metadata: undefined, // Default: undefined

    // Project name.
    name: process.env.NEXT_PUBLIC_APP_NAME ?? "<app-name>", // Default: undefined

    // Directory where test artifacts (screenshots, videos, traces) are stored.
    outputDir: "./tests/e2e/test-results", // Default: "./test-results"

    // Preserves test output.
    preserveOutput: "always", // Default: "always"

    // Settings for specific projects (e.g. different browsers).
    projects: [
        {
            name: "Chrome", // Default: undefined
            use: {
                ...devices["Desktop Chrome"],
                viewport: { width: 1280, height: 720 },
                channel: "chrome", // Default: undefined
                // A synthetic microphone for voice notes (assistant.spec.ts), granted without a prompt
                launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
            },
            dependencies: [], // Default: []
        },
        /* Disabled
        {
            name: "Firefox",
            use: { ...devices["Desktop Firefox"] },
        },
        {
            name: "WebKit",
            use: { ...devices["Desktop Safari"] },
        },
        */
    ],

    // Whether to suppress test output in the console.
    // quiet: false, // Default: false

    // Number of times to repeat each test.
    // repeatEach: 1, // Default: 1

    /* // Slow test report settings.
    reportSlowTests: {
        max: 5, // Default: 5
        threshold: 15000, // Default: 15000ms
    },
    */

    // Reporters used to show test results: `list` everywhere (never serves an HTML report that blocks local/agent runs), plus JUnit in CI.
    reporter: process.env.CI
        ? [
              // Default: "list"
              ["list"],
              ["junit", { outputFile: "junit.xml" }],
          ]
        : [["list"]],

    // Ignores test files based on .gitignore
    respectGitIgnore: false, // Default: undefined

    // Number of retries of failed tests.
    retries: process.env.CI ? 2 : 0, // Default: 0

    /* // Splits the test run into shards
    shard: {
        current: 1, // Default: 1
        total: 1, // Default: 1
    },
    */

    // Snapshot path template.
    snapshotPathTemplate: "./tests/e2e/snapshots/{testFile}{arg}{ext}", // Default: undefined

    // Directory where the tests are.
    testDir: "./tests/e2e/specs", // Default: "./tests"

    // Global patterns of test files to ignore.
    // testIgnore: "**/pageobjects/**", // Default: undefined

    // Global patterns that identify test files.
    // testMatch: "**/*.@(spec|test).?(c|m)[jt]s?(x)", // Default: **/*.@(spec|test).?(c|m)[jt]s?(x)

    // Timeout of each test.
    timeout: 300000, // Default: 30000

    // Path to a Playwright-only TypeScript config.
    // tsconfig: './tsconfig.test.json', // Default: undefined

    // Updates snapshots.
    // updateSnapshots: "missing", // Default: "missing"

    // Snapshot update method.
    // updateSourceMethod: "patch", // Default: "patch"

    // Global browser and page settings.
    use: {
        // Accepts downloads.
        // acceptDownloads: true, // Default: true

        // Timeout of actions.
        actionTimeout: 30000, // Default: 0

        // Base URL for actions like `await page.goto("/")`.
        baseURL, // Default: undefined

        // Browser name.
        // browserName: "chromium", // Default: "chromium"

        // Bypasses the Content Security Policy.
        // bypassCSP: false, // Default: false

        /* Client certificate
        clientCertificates: [{
            origin: 'https://example.com', // Default: undefined
            certPath: './cert.pem', // Default: undefined
            keyPath: './key.pem', // Default: undefined
            passphrase: 'mysecretpassword', // Default: undefined
        }],

        // Color scheme.
        // colorScheme: "light", // Default: "light"

        /* // Connection options.
        connectOptions: {
            wsEndpoint: undefined, // Default: undefined
            slowMo: 0, // Default: 0
            timeout: 30000, // Default: 30000ms
            headers: undefined, // Default: undefined
        },
        */

        // Context options.
        // contextOptions: {}, // Default: {}

        // Device scale factor.
        // deviceScaleFactor: 1, // Default: 1

        // Extra HTTP headers.
        // extraHTTPHeaders: {}, // Default: {}

        /* // Geolocation.
        geolocation: {
            longitude: 0, // Default: 0
            latitude: 0, // Default: 0
            accuracy: 0, // Default: 0
        },
        */

        // Enables touch events.
        // hasTouch: false, // Default: false

        // Launches the browser headless.
        // headless: true, // Default: true

        /* // HTTP authentication credentials.
        httpCredentials: {
            username: undefined, // Default: undefined
            password: undefined, // Default: undefined
            origin: undefined, // Default: undefined
        },
        */

        // Ignores HTTPS errors.
        // ignoreHTTPSErrors: false, // Default: false

        // Mobile device emulation.
        // isMobile: false, // Default: false

        // JavaScript enabled.
        // javaScriptEnabled: true, // Default: true

        /* // Browser launch options.
        launchOptions: {
            devtools: false, // Default: false
            slowMo: 0, // Default: 0
            // There are more options...
        },
        */

        // Browser locale (the app is tested in English; i18n.spec.ts covers other languages).
        locale: "en-US", // Default: undefined

        // Navigation timeout.
        navigationTimeout: 30000, // Default: 0 (no timeout)

        // Emulates offline mode.
        // offline: false, // Default: false

        // Permissions.
        // permissions: [], // Default: []

        /* // Proxy settings.
        proxy: {
            bypass: undefined, // Default: undefined
            password: undefined, // Default: undefined
            server: undefined, // Default: undefined
            username: undefined, // Default: undefined
        },
        */

        // Takes screenshots.
        screenshot: {
            mode: "only-on-failure", // Default: "off"
            fullPage: true, // Default: false
            omitBackground: false, // Default: false
        },

        // Lets sites register Service Workers.
        // serviceWorkers: "allow", // Default: "allow"

        // Stored state (session saved by global-setup).
        storageState: "tests/e2e/.auth/usuario.json", // Default: undefined

        // Test ID attribute.
        // testIdAttribute: "data-testid", // Default: "data-testid"

        // Time zone.
        timezoneId: "UTC", // Default: "UTC"

        // Tracing settings.
        trace: {
            mode: "on-first-retry", // Default: "off"
            attachments: true, // Default: true
            snapshots: true, // Default: true
            screenshots: true, // Default: true
            sources: true, // Default: true
        },

        // User agent.
        // userAgent: undefined, // Default: undefined

        // Video settings.
        video: {
            mode: "on-first-retry", // Default: "off"
            size: {
                width: 1280, // Default: 800
                height: 720, // Default: 450
            },
        },

        // Viewport width and height.
        viewport: {
            width: 1280, // Default: 1280
            height: 720, // Default: 720
        },
    },

    // Local web server started before the tests (output saved to .next/e2e-dev-server.log, matching e2e-prod.sh).
    webServer: process.env.E2E_BASE_URL
        ? undefined
        : {
              command: "bash -c 'mkdir -p .next && exec npm run dev > .next/e2e-dev-server.log 2>&1'", // Default: undefined
              env: serverEnv, // Default: {}
              reuseExistingServer: !process.env.CI, // Default: false
              // The first request compiles the app in dev mode: slow machines and CI runners need more than 60s
              timeout: 180_000, // Default: 60000
              url: baseURL,
          },

    // Maximum concurrent workers. Against a built server (CI, or E2E_BASE_URL as `npm run test:e2e:prod` sets it) 4
    // workers ran a 70-test subset in 3.9 min against 5.5 with 2, memory to spare; against `next dev` each worker adds
    // concurrent route compiles, so it stays at 2.
    workers: process.env.CI || process.env.E2E_BASE_URL ? 4 : 2, // Default: 1
});
