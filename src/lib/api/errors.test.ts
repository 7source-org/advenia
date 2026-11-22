import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError, toErrorResponse } from "./errors";

describe("toErrorResponse", () => {
    it("uses the ApiError status and code", async () => {
        const response = toErrorResponse(ApiError.notFound("Document not found"), "req-1");

        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({
            error: { code: "NOT_FOUND", message: "Document not found", requestId: "req-1" },
        });
    });

    it("includes Retry-After on 429", () => {
        const response = toErrorResponse(ApiError.tooManyRequests(30));

        expect(response.status).toBe(429);
        expect(response.headers.get("Retry-After")).toBe("30");
    });

    it("turns a zod validation error into a 400 with the fields", async () => {
        const result = z.object({ email: z.email() }).safeParse({ email: "invalid" });
        const response = toErrorResponse(result.error);
        const body = await response.json();

        expect(response.status).toBe(400);
        expect(body.error.code).toBe("VALIDATION_ERROR");
        expect(body.error.details.fieldErrors.email).toHaveLength(1);
    });

    it("does not leak the message of unexpected errors", async () => {
        const response = toErrorResponse(new Error("database password: 123"));
        const body = await response.json();

        expect(response.status).toBe(500);
        expect(body.error.code).toBe("INTERNAL_ERROR");
        expect(JSON.stringify(body)).not.toContain("123");
    });
});
