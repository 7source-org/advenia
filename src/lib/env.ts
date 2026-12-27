import { z } from "zod";
import { locales } from "@/i18n/config";
import { timeZoneSchema } from "@/i18n/time-zone-schema";

// Empty variables in .env (`VAR=`) arrive as "" — treat them as missing.
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" ? undefined : v), schema.optional());
const bool = z.stringbool();

/** "no-reply@myapp.com" or "My App <no-reply@myapp.com>" — anything else becomes an invalid SMTP sender. */
const isSender = (value: string) => {
    const match = /^\s*(?:[^<>]*<([^<>\s]+)>|([^<>\s]+))\s*$/.exec(value);
    const address = match?.[1] ?? match?.[2];
    return address !== undefined && z.email().safeParse(address).success;
};

const schema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    NEXT_PUBLIC_APP_URL: z.url(),
    NEXT_PUBLIC_APP_NAME: z.string().min(1),
    /** Default language: used when the user has no preference and the browser's language isn't supported */
    APP_DEFAULT_LOCALE: z.enum(locales).default("en"),
    /** Default IANA time zone: used when the user has no preference and the browser's zone is unknown */
    APP_DEFAULT_TIMEZONE: timeZoneSchema.default("UTC"),

    DATABASE_URL: z.url(),
    /** Connections per process (replicas × this must stay below the server's max_connections) */
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    /** Queries running longer are cancelled (ms, 0 = no limit) — a stuck query must not hold a connection forever */
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),

    BETTER_AUTH_SECRET: z.string().min(32, "generate with: openssl rand -base64 32"),
    AI_LOCAL_URLS: z
        .string()
        .default("")
        .transform((value) =>
            value
                .split(",")
                .map((url) => url.trim())
                .filter(Boolean),
        ),
    /** The official documentation site the assistant caches its guides from */
    ASSISTANT_DOCS_URL: z.url({ protocol: /^https?$/ }).default("https://advenia.7source.org"),
    /** Lets ASSISTANT_DOCS_URL itself (never a redirect elsewhere) be a local address: tests only */
    ASSISTANT_DOCS_ALLOW_LOCAL_URL: bool.default(false),
    /** Origins (comma-separated) a Church web source may read at a local address, never a redirect elsewhere: tests only */
    ASSISTANT_WEB_ALLOW_LOCAL_ORIGINS: z
        .string()
        .default("")
        .transform((value) =>
            value
                .split(",")
                .map((origin) => origin.trim())
                .filter(Boolean),
        ),
    /** Limits of each fetch of a public page (official guides, Church web sources), redirects included */
    ASSISTANT_FETCH_TIMEOUT_SECONDS: z.coerce.number().positive().max(120).default(15),
    ASSISTANT_FETCH_MAX_MB: z.coerce.number().positive().max(100).default(5),
    BETTER_AUTH_URL: z.url(),

    /** Anyone can create an account. false = invite-only (admins invite from the Users screen) */
    AUTH_SIGN_UP_ENABLED: bool.default(true),
    /** New accounts must confirm their e-mail before signing in (needs an e-mail transport) */
    AUTH_REQUIRE_EMAIL_VERIFICATION: bool.default(false),
    /** E-mails that become admins when they sign up (comma-separated) — bootstraps a new installation */
    AUTH_ADMIN_EMAILS: z
        .string()
        .default("")
        .transform((value) =>
            value
                .split(",")
                .map((email) => email.trim().toLowerCase())
                .filter(Boolean),
        ),

    // Social sign-in: each provider is enabled when its id and secret are set (src/lib/auth/social.ts)
    AUTH_GOOGLE_CLIENT_ID: optional(z.string()),
    AUTH_GOOGLE_CLIENT_SECRET: optional(z.string()),
    AUTH_MICROSOFT_CLIENT_ID: optional(z.string()),
    AUTH_MICROSOFT_CLIENT_SECRET: optional(z.string()),
    /** "common" (any Microsoft account), "organizations", "consumers" or a tenant id (only that organization) */
    AUTH_MICROSOFT_TENANT_ID: z.string().default("common"),
    AUTH_GITHUB_CLIENT_ID: optional(z.string()),
    AUTH_GITHUB_CLIENT_SECRET: optional(z.string()),

    STORAGE_MAX_FILE_SIZE_MB: z.coerce.number().positive().default(25),
    /** Largest Church export accepted by a Church import (an upload's size is stored as a 32-bit integer) */
    CHURCH_IMPORT_MAX_FILE_SIZE_MB: z.coerce.number().positive().max(2047).default(1024),
    STORAGE_S3_ENDPOINT: optional(z.url()),
    STORAGE_S3_REGION: z.string().min(1).default("us-east-1"),
    STORAGE_S3_BUCKET: z.string().min(1),
    STORAGE_S3_ACCESS_KEY_ID: z.string().min(1),
    STORAGE_S3_SECRET_ACCESS_KEY: z.string().min(1),
    STORAGE_S3_FORCE_PATH_STYLE: bool.default(false),

    EMAIL_TRANSPORT: z.enum(["smtp", "resend"]).default("smtp"),
    SMTP_HOST: optional(z.string()),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    /** true for implicit TLS (port 465); false uses STARTTLS when the server offers it */
    SMTP_SECURE: bool.default(false),
    SMTP_USER: optional(z.string()),
    SMTP_PASSWORD: optional(z.string()),
    RESEND_API_KEY: optional(z.string().trim().min(1)),
    RESEND_API_URL: z.url().default("https://api.resend.com"),
    RESEND_TIMEOUT_MS: z.coerce.number().int().positive().max(30_000).default(10_000),
    RESEND_WEBHOOK_SECRET: optional(z.string().regex(/^whsec_[A-Za-z0-9+/]{22,}={0,2}$/)),
    /** Sender, e.g. "My App <no-reply@myapp.com>" */
    EMAIL_FROM: z.string().refine(isSender, 'must be an e-mail address or "Name <address>"').default("no-reply@example.com"),

    /** Run the background job worker in this process (set false on replicas that only serve requests) */
    JOBS_WORKER_ENABLED: bool.default(true),

    /** Lets webhooks target http:// and private/local addresses (development and tests only — SSRF risk) */
    WEBHOOKS_ALLOW_LOCAL_URLS: bool.default(false),
    EVOLUTION_ALLOW_LOCAL_URLS: bool.default(false),
    /** Meta Graph API base, with its version. Point it at a local fake only in tests */
    META_GRAPH_API_URL: z.url().default("https://graph.facebook.com/v23.0"),
    /** Lets the Graph API base and the public origin of Meta template links be http:// or private (tests only) */
    META_ALLOW_LOCAL_URLS: bool.default(false),
    /** Days of webhook delivery history kept for troubleshooting */
    WEBHOOK_DELIVERY_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    /** Seconds a Person's changes wait for more before their Notification goes out (default 10 minutes; tests: a few) */
    NOTIFICATION_QUIET_WINDOW_SECONDS: z.coerce.number().int().min(0).default(600),

    // OpenTelemetry (traces of requests, database queries and fetches). Off unless an OTLP endpoint is set.
    // The exporter also reads the other standard OTEL_* variables (OTEL_EXPORTER_OTLP_HEADERS for API keys...).
    OTEL_EXPORTER_OTLP_ENDPOINT: optional(z.url()),
    /** Service name in the traces (default: NEXT_PUBLIC_APP_NAME) */
    OTEL_SERVICE_NAME: optional(z.string()),

    // Graceful shutdown (production image: NEXT_MANUAL_SIG_HANDLE=true). On SIGTERM: readiness answers 503, requests
    // in flight get SHUTDOWN_DRAIN_SECONDS, running jobs up to SHUTDOWN_JOBS_TIMEOUT_SECONDS — keep the sum below
    // the orchestrator's grace period (Kubernetes terminationGracePeriodSeconds, default 30).
    NEXT_MANUAL_SIG_HANDLE: bool.default(false),
    SHUTDOWN_DRAIN_SECONDS: z.coerce.number().min(0).default(5),
    SHUTDOWN_JOBS_TIMEOUT_SECONDS: z.coerce.number().positive().default(20),

    /** Rate limits (API, Server Actions, sign-in). false ONLY for automated tests — never in production */
    RATE_LIMIT_ENABLED: bool.default(true),
    /** Number of trusted reverse proxies appending to X-Forwarded-For (0 ignores X-Forwarded-For). */
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).default(1),

    LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
    AUDIT_LOG_ENABLED: bool.default(true),
    /** Days the audit log is kept (deleted by the daily maintenance job). 0 = forever */
    AUDIT_LOG_RETENTION_DAYS: z.coerce.number().int().min(0).default(365),
    METRICS_TOKEN: optional(z.string()),
    /** Origins allowed to call /api/v1 from a browser (comma-separated, "*" = any). Empty = no CORS */
    API_CORS_ORIGINS: z
        .string()
        .default("")
        .transform((value) =>
            value
                .split(",")
                .map((origin) => origin.trim())
                .filter(Boolean),
        ),
    API_DOCS_ENABLED: optional(bool),
    /** Logs every /api/v1 response whose status its OpenAPI operation leaves out. ONLY for E2E test servers */
    API_CHECK_DOCUMENTED_STATUS: bool.default(false),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
    const result = schema
        .refine((value) => value.EMAIL_TRANSPORT !== "resend" || value.RESEND_API_KEY !== undefined, {
            path: ["RESEND_API_KEY"],
            message: "Required when EMAIL_TRANSPORT is resend",
        })
        .refine((value) => value.EMAIL_TRANSPORT !== "resend" || value.RESEND_WEBHOOK_SECRET !== undefined, {
            path: ["RESEND_WEBHOOK_SECRET"],
            message: "Required when EMAIL_TRANSPORT is resend",
        })
        .refine((value) => value.EMAIL_TRANSPORT !== "resend" || Boolean(source.EMAIL_FROM?.trim()), {
            path: ["EMAIL_FROM"],
            message: "An explicit sender is required when EMAIL_TRANSPORT is resend",
        })
        .refine(
            (value) => {
                if (value.NODE_ENV !== "production" || !value.AUTH_SIGN_UP_ENABLED || value.AUTH_REQUIRE_EMAIL_VERIFICATION) return true;
                const hasSocial = Boolean(
                    (value.AUTH_GOOGLE_CLIENT_ID && value.AUTH_GOOGLE_CLIENT_SECRET) ||
                    (value.AUTH_MICROSOFT_CLIENT_ID && value.AUTH_MICROSOFT_CLIENT_SECRET) ||
                    (value.AUTH_GITHUB_CLIENT_ID && value.AUTH_GITHUB_CLIENT_SECRET),
                );
                return !hasSocial && value.AUTH_ADMIN_EMAILS.length === 0;
            },
            {
                path: ["AUTH_REQUIRE_EMAIL_VERIFICATION"],
                message:
                    "Must be true in production when AUTH_SIGN_UP_ENABLED is true and social sign-in or AUTH_ADMIN_EMAILS is configured",
            },
        )
        .safeParse(source);
    if (!result.success) {
        const issues = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
        throw new Error(`Invalid environment variables (see .env.example):\n${issues}`);
    }
    return result.data;
}

// SKIP_ENV_VALIDATION=1 allows `next build` without secrets (e.g. Docker image build): required variables
// may be missing, but defaults still apply. At runtime the full validation always runs.
export const env: Env = process.env.SKIP_ENV_VALIDATION ? (schema.partial().parse(process.env) as Env) : parseEnv(process.env);

export const apiDocsEnabled = env.API_DOCS_ENABLED ?? env.NODE_ENV !== "production";
