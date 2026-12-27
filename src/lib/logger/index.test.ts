// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LOG_REDACT_PATHS } from "./index";

describe("logger redaction", () => {
    it("redacts API keys, webhook tokens and integration secrets in addition to auth headers", () => {
        expect(LOG_REDACT_PATHS).toEqual(
            expect.arrayContaining([
                "password",
                "*.password",
                "token",
                "*.token",
                "apiKey",
                "*.apiKey",
                "secret",
                "*.secret",
                "appSecret",
                "*.appSecret",
                "headers.authorization",
                "headers.cookie",
                'headers["x-api-key"]',
                'headers["x-advenia-evolution-token"]',
            ]),
        );
    });
});
