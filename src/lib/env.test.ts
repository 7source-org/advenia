import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const valid = {
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    NEXT_PUBLIC_APP_NAME: "App",
    DATABASE_URL: "postgresql://u:p@localhost:5432/app",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "http://localhost:3000",
    STORAGE_S3_BUCKET: "app",
    STORAGE_S3_ACCESS_KEY_ID: "key",
    STORAGE_S3_SECRET_ACCESS_KEY: "secret",
};

describe("parseEnv", () => {
    it("applies the defaults", () => {
        const env = parseEnv(valid);

        expect(env.LOG_LEVEL).toBe("info");
        expect(env.AUDIT_LOG_ENABLED).toBe(true);
        expect(env.STORAGE_MAX_FILE_SIZE_MB).toBe(25);
        expect(env.STORAGE_S3_FORCE_PATH_STYLE).toBe(false);
        expect(env.APP_DEFAULT_LOCALE).toBe("en");
        expect(env.APP_DEFAULT_TIMEZONE).toBe("UTC");
    });

    it("parses booleans and numbers from .env", () => {
        const env = parseEnv({ ...valid, AUDIT_LOG_ENABLED: "false", STORAGE_S3_FORCE_PATH_STYLE: "true", STORAGE_MAX_FILE_SIZE_MB: "10" });

        expect(env.AUDIT_LOG_ENABLED).toBe(false);
        expect(env.STORAGE_S3_FORCE_PATH_STYLE).toBe(true);
        expect(env.STORAGE_MAX_FILE_SIZE_MB).toBe(10);
    });

    it("treats empty variables as missing", () => {
        const env = parseEnv({ ...valid, STORAGE_S3_ENDPOINT: "", METRICS_TOKEN: "", API_DOCS_ENABLED: "" });

        expect(env.STORAGE_S3_ENDPOINT).toBeUndefined();
        expect(env.METRICS_TOKEN).toBeUndefined();
        expect(env.API_DOCS_ENABLED).toBeUndefined();
    });

    it("lists every invalid variable in the error", () => {
        expect(() => parseEnv({ ...valid, DATABASE_URL: "not-a-url", BETTER_AUTH_SECRET: "short" })).toThrow(
            /DATABASE_URL[\s\S]*BETTER_AUTH_SECRET|BETTER_AUTH_SECRET[\s\S]*DATABASE_URL/,
        );
    });
    it("accepts a supported locale and an IANA time zone", () => {
        const env = parseEnv({ ...valid, APP_DEFAULT_LOCALE: "pt-BR", APP_DEFAULT_TIMEZONE: "America/Sao_Paulo" });

        expect(env.APP_DEFAULT_LOCALE).toBe("pt-BR");
        expect(env.APP_DEFAULT_TIMEZONE).toBe("America/Sao_Paulo");
    });

    it("uses SMTP unless the Instance explicitly selects Resend", () => {
        expect(parseEnv({ ...valid, RESEND_API_KEY: "re_example" })).toHaveProperty("EMAIL_TRANSPORT", "smtp");
        expect(() => parseEnv({ ...valid, EMAIL_TRANSPORT: "resend" })).toThrow(/RESEND_API_KEY/);
        const resend = { ...valid, EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "re_example", EMAIL_FROM: "app@example.com" };
        expect(() => parseEnv(resend)).toThrow(/RESEND_WEBHOOK_SECRET/);
        expect(parseEnv({ ...resend, RESEND_WEBHOOK_SECRET: "whsec_cmVzZW5kLXVuaXQtdGVzdC1zaWduaW5nLWtleQ==" })).toHaveProperty(
            "EMAIL_TRANSPORT",
            "resend",
        );
    });

    it("accepts an e-mail sender with or without a display name", () => {
        expect(parseEnv({ ...valid, EMAIL_FROM: "no-reply@myapp.com" }).EMAIL_FROM).toBe("no-reply@myapp.com");
        expect(parseEnv({ ...valid, EMAIL_FROM: "My App <no-reply@myapp.com>" }).EMAIL_FROM).toBe("My App <no-reply@myapp.com>");
    });

    it("rejects a sender that SMTP servers would refuse", () => {
        expect(() => parseEnv({ ...valid, EMAIL_FROM: "<app-name> <no-reply@example.com>" })).toThrow(/EMAIL_FROM/);
        expect(() => parseEnv({ ...valid, EMAIL_FROM: "My App" })).toThrow(/EMAIL_FROM/);
    });

    it("rejects an unsupported locale and an unknown time zone", () => {
        expect(() => parseEnv({ ...valid, APP_DEFAULT_LOCALE: "fr" })).toThrow(/APP_DEFAULT_LOCALE/);
        expect(() => parseEnv({ ...valid, APP_DEFAULT_TIMEZONE: "Mars/Olympus" })).toThrow(/APP_DEFAULT_TIMEZONE/);
    });

    it("requires e-mail verification in production when open sign-up is combined with social sign-in or AUTH_ADMIN_EMAILS", () => {
        expect(() =>
            parseEnv({
                ...valid,
                NODE_ENV: "production",
                AUTH_SIGN_UP_ENABLED: "true",
                AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
                AUTH_GOOGLE_CLIENT_ID: "google-id",
                AUTH_GOOGLE_CLIENT_SECRET: "google-secret",
            }),
        ).toThrow(/AUTH_REQUIRE_EMAIL_VERIFICATION/);

        expect(() =>
            parseEnv({
                ...valid,
                NODE_ENV: "production",
                AUTH_SIGN_UP_ENABLED: "true",
                AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
                AUTH_ADMIN_EMAILS: "admin@example.com",
            }),
        ).toThrow(/AUTH_REQUIRE_EMAIL_VERIFICATION/);

        // Safe when e-mail verification is enabled or sign-up is invite-only
        expect(
            parseEnv({
                ...valid,
                NODE_ENV: "production",
                AUTH_SIGN_UP_ENABLED: "true",
                AUTH_REQUIRE_EMAIL_VERIFICATION: "true",
                AUTH_GOOGLE_CLIENT_ID: "google-id",
                AUTH_GOOGLE_CLIENT_SECRET: "google-secret",
                AUTH_ADMIN_EMAILS: "admin@example.com",
            }).AUTH_REQUIRE_EMAIL_VERIFICATION,
        ).toBe(true);

        expect(
            parseEnv({
                ...valid,
                NODE_ENV: "production",
                AUTH_SIGN_UP_ENABLED: "false",
                AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
                AUTH_GOOGLE_CLIENT_ID: "google-id",
                AUTH_GOOGLE_CLIENT_SECRET: "google-secret",
            }).AUTH_SIGN_UP_ENABLED,
        ).toBe(false);
    });
});
