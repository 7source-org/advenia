import { describe, expect, it } from "vitest";
import { documentsStatus, openApiPath } from "@/lib/api/documented-status";

const paths = {
    "/api/v1/churches/{id}/persons": { get: { responses: { "200": {}, "401": {}, "404": {} } } },
    "/api/v1/uploads": { post: { responses: { "201": {}, "4XX": {} } } },
};

describe("documentsStatus", () => {
    it("reads the route pattern as its OpenAPI path", () => {
        expect(openApiPath("/api/v1/churches/[id]/persons/[personId]")).toBe("/api/v1/churches/{id}/persons/{personId}");
        expect(openApiPath("/api/v1/files/[...key]")).toBe("/api/v1/files/{key}");
    });

    it("accepts a documented status, a range and an unexpected 500", () => {
        expect(documentsStatus(paths, "/api/v1/churches/[id]/persons", "GET", 404)).toBe(true);
        expect(documentsStatus(paths, "/api/v1/uploads", "POST", 413)).toBe(true);
        expect(documentsStatus(paths, "/api/v1/churches/[id]/persons", "GET", 500)).toBe(true);
        expect(documentsStatus(paths, "/api/v1/churches/[id]/persons", "HEAD", 200)).toBe(true);
    });

    it("refuses a status the operation leaves out, another method and an undocumented route", () => {
        expect(documentsStatus(paths, "/api/v1/churches/[id]/persons", "GET", 409)).toBe(false);
        expect(documentsStatus(paths, "/api/v1/churches/[id]/persons", "PATCH", 200)).toBe(false);
        expect(documentsStatus(paths, "/api/v1/nowhere", "GET", 200)).toBe(false);
    });
});
