import { describe, expect, it } from "vitest";
import { exportPasswordFormSchema, requestChurchExportSchema } from "./schemas";

const t = ((key: string) => key) as never;
const accepts = (password: string) => requestChurchExportSchema(t).safeParse({ acknowledged: true, password }).success;

describe("the export's password", () => {
    it("has at least 12 characters, and at most 128", () => {
        expect(accepts("eleven char")).toBe(false);
        expect(accepts("twelve chars")).toBe(true);
        expect(accepts("a".repeat(128))).toBe(true);
        expect(accepts("a".repeat(129))).toBe(false);
    });

    it("is typed the same twice in the form", () => {
        const form = exportPasswordFormSchema(t);
        expect(form.safeParse({ password: "twelve chars", confirmPassword: "twelve chars" }).success).toBe(true);
        const refused = form.safeParse({ password: "twelve chars", confirmPassword: "twelve charz" });
        expect(refused.error!.issues).toMatchObject([{ path: ["confirmPassword"], message: "passwordsMismatch" }]);
    });
});
