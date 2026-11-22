import { describe, expect, it } from "vitest";
import { safeCallbackUrl } from "./redirect";

describe("safeCallbackUrl", () => {
    it("keeps paths of this app", () => {
        expect(safeCallbackUrl("/users?page=2")).toBe("/users?page=2");
    });

    it.each(["https://evil.example", "//evil.example", "/\\evil.example", "", null, undefined])("rejects %s", (value) => {
        expect(safeCallbackUrl(value)).toBe("/");
    });
});
