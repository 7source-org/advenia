import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { linkMetadata, readLink } from "./link-page";

describe("readLink", () => {
    it("gives what the link opens", async () => {
        expect(await readLink(async () => ({ name: "Rosa" }))).toEqual({ data: { name: "Rosa" } });
    });

    it.each([
        ["invalid", ApiError.notFound("Unknown link", "INVITATION_NOT_FOUND")],
        ["expired", ApiError.conflict("Too late", "INVITATION_EXPIRED")],
        ["expired", ApiError.conflict("Too late", "CONSENT_LINK_EXPIRED")],
        ["invalid", ApiError.conflict("Something else changed", "PERSON_INACTIVE")],
    ])("says that the link is %s, and nothing else of the refusal", async (refused, error) => {
        expect(await readLink(() => Promise.reject(error))).toEqual({ refused });
    });

    it.each([ApiError.tooManyRequests(60), new Error("The database is gone")])(
        "leaves any other failure to the error page: %s",
        async (error) => {
            await expect(readLink(() => Promise.reject(error))).rejects.toBe(error);
        },
    );
});

it("linkMetadata keeps a page opened by a token out of search engines and out of referrers", () => {
    expect(linkMetadata("Invitation")).toEqual({ title: "Invitation", robots: { index: false, follow: false }, referrer: "no-referrer" });
});
