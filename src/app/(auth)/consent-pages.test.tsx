import { render, screen } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as service from "@/features/privacy/service";
import { ApiError } from "@/lib/api/errors";
import en from "../../../messages/en.json";
import ManagedDataPage from "./consent-management/[token]/data/page";
import ManagementPage from "./consent-management/[token]/page";
import RequestPage from "./consent/[token]/page";

// What the pages of a private link read, when, and what they say when the service refuses it

vi.mock("@/features/privacy/service", () => ({
    getConsentPage: vi.fn(),
    getRequestedWhatsAppAuthorization: vi.fn(),
    getConsentManagement: vi.fn(),
    getManagedWhatsAppAuthorization: vi.fn(),
    getManagedData: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
    getTranslations: async (namespace: "Consent") => createTranslator({ locale: "en", messages: en, namespace }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null, sessionActor: vi.fn() }));
vi.mock("./notice-language", () => ({ noticeLanguage: async () => "en" }));
// The pages themselves, without the messages of their areas around them
vi.mock("@/i18n/area-messages", () => ({ withMessages: (_area: string, Screen: unknown) => Screen }));
vi.mock("@/components/logo", () => ({ Logo: () => null }));
vi.mock("./consent/[token]/consent-card", () => ({ ConsentCard: () => null }));
vi.mock("./consent-management/[token]/management-card", () => ({ ManagementCard: () => null }));

const props = { params: Promise.resolve({ token: "a-token" }) };
const never = new Promise<never>(() => {});

beforeEach(() => void vi.resetAllMocks());

describe.each([
    ["the request", RequestPage, service.getConsentPage, service.getRequestedWhatsAppAuthorization, "Your consent"],
    ["its management", ManagementPage, service.getConsentManagement, service.getManagedWhatsAppAuthorization, "Manage consent"],
])("the page of %s", (_name, Page, notice, authorization, title) => {
    it("reads the WhatsApp authorization without waiting for the notice", async () => {
        vi.mocked(notice).mockReturnValue(never);
        vi.mocked(authorization).mockReturnValue(never);
        void Page(props);
        await vi.waitFor(() => expect(authorization).toHaveBeenCalledExactlyOnceWith(null, "a-token"));
        expect(notice).toHaveBeenCalledOnce();
    });

    it("shows only that the link opens nothing when the token is refused, whichever read says it first", async () => {
        const refusal = ApiError.notFound("Unknown", "CONSENT_LINK_NOT_FOUND");
        vi.mocked(notice).mockReturnValue(new Promise<never>((_resolve, reject) => setTimeout(() => reject(refusal), 5)));
        vi.mocked(authorization).mockRejectedValue(refusal);
        render(await Page(props));
        expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
        expect(screen.getByText(/^This link is no longer valid\./)).toBeInTheDocument();
        expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });
});

describe("the page of the data", () => {
    it("read too many times: says how long to wait and leads back to the choices", async () => {
        vi.mocked(service.getManagedData).mockRejectedValue(ApiError.tooManyRequests(1741));
        render(await ManagedDataPage(props));
        expect(screen.getByRole("heading", { level: 1, name: "This data can’t be shown right now" })).toBeInTheDocument();
        expect(screen.getByText(/too many times\. Try again in 30 minutes\./)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Manage consent" })).toHaveAttribute("href", "/consent-management/a-token");
    });

    it("of an old link: explains it, with no link that would ask to sign in", async () => {
        vi.mocked(service.getManagedData).mockRejectedValue(ApiError.notFound("Unknown", "CONSENT_LINK_NOT_FOUND"));
        render(await ManagedDataPage(props));
        expect(screen.getByText(/^This link is no longer valid\. Use the link in the latest message/)).toBeInTheDocument();
        expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });

    it("leaves any other failure to the error page", async () => {
        const failure = new Error("The database is gone");
        vi.mocked(service.getManagedData).mockRejectedValue(failure);
        await expect(ManagedDataPage(props)).rejects.toBe(failure);
    });
});
