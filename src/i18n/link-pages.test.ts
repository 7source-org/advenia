import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";

/** The request: its path, its cookies, its browser's language and who is signed in */
const request = vi.hoisted(() => ({ path: "/", cookies: new Map<string, string>(), browser: "en", session: null as unknown }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers({ "x-request-path": request.path, "accept-language": request.browser }),
    cookies: async () => ({
        get: (name: string) => (request.cookies.has(name) ? { value: request.cookies.get(name) } : undefined),
        set: (name: string, value: string) => request.cookies.set(name, value),
    }),
}));
vi.mock("next-intl/server", () => ({ getRequestConfig: (config: unknown) => config, getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/auth", () => ({ getSession: async () => request.session, sessionActor: (user: object) => user }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: vi.fn(), getClientIp: () => "203.0.113.1" }));
vi.mock("@/features/churches/service", () => ({ resolveChurchContext: vi.fn() }));
const updatePreferences = vi.hoisted(() => vi.fn());
vi.mock("@/features/preferences/service", () => ({ updatePreferences }));

/** A valid token opens a page of a Person who reads in Portuguese */
const opened = vi.hoisted(() => vi.fn());
vi.mock("@/features/response-links/service", () => ({ getResponseLink: opened }));
vi.mock("@/features/stop-reminders/service", () => ({ getStopReminders: opened }));
vi.mock("@/features/whatsapp/service", () => ({ getWhatsAppOptOut: opened }));
vi.mock("@/features/notifications/service", () => ({ getWhatsAppAction: opened }));

const { default: config } = await import("./request");
const { setLocaleAction } = await import("./actions");
const languageOf = async (path: string) => {
    request.path = path;
    return (await (config as unknown as () => Promise<{ locale: string }>)()).locale;
};
const choose = async (path: string, locale: string) => {
    request.path = path;
    expect(await setLocaleAction(locale)).toMatchObject({ ok: true });
};
const signedIn = { user: { id: "u1", locale: "es-419" }, session: { id: "s1" } };

beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(request, { path: "/", cookies: new Map(), browser: "en", session: null });
    opened.mockImplementation(async (_actor: unknown, token: string) => {
        if (token !== "valid") throw ApiError.notFound("Unknown", "RESPONSE_LINK_NOT_FOUND");
        return { type: "details", language: "pt-BR" };
    });
});

describe("the language of the pages about one person", () => {
    const pages = ["/respond/valid", "/stop-reminders/valid", "/whatsapp-opt-out/valid", "/whatsapp-action/valid"];

    it.each(pages)("%s is whole in the Person's language, whatever the reader's or an earlier choice elsewhere", async (path) => {
        expect(await languageOf(path)).toBe("pt-BR");
        request.cookies.set("locale", "es-419");
        expect(await languageOf(path)).toBe("pt-BR");
        request.session = signedIn;
        expect(await languageOf(path)).toBe("pt-BR");
    });

    it("a link that opens nothing answers in the reader's", async () => {
        request.browser = "es-MX";
        expect(await languageOf("/respond/altered")).toBe("es-419");
    });

    it("a WhatsApp button that opens another page has no Person's language", async () => {
        opened.mockResolvedValue({ type: "consent", consentToken: "x" });
        expect(await languageOf("/whatsapp-action/valid")).toBe("en");
    });

    it("no other page reads a link", async () => {
        for (const path of ["/", "/sign-in", "/central/people", "/invitation/valid", "/consent/valid"]) await languageOf(path);
        expect(opened).not.toHaveBeenCalled();
    });
});

describe("choosing a language on a link page", () => {
    const pages = ["respond", "stop-reminders", "whatsapp-opt-out", "whatsapp-action", "consent", "consent-management", "invitation"];

    it.each(pages)("/%s changes to it, and the account signed in there does not", async (page) => {
        request.session = signedIn;
        await choose(`/${page}/valid`, "en");

        expect(await languageOf(`/${page}/valid`)).toBe("en");
        expect(updatePreferences).not.toHaveBeenCalled();
        // Nor what the account sees elsewhere on this browser, when it never chose a language
        expect([...request.cookies.keys()]).not.toContain("locale");
    });

    it("lasts for that link only", async () => {
        await choose("/respond/another", "es-419");
        expect(await languageOf("/respond/valid")).toBe("pt-BR");
    });

    it("goes with the person to their data", async () => {
        await choose("/consent-management/valid", "es-419");
        expect(await languageOf("/consent-management/valid/data")).toBe("es-419");
    });

    it("keeps the token out of what the browser stores", async () => {
        await choose("/respond/valid", "es-419");
        expect(JSON.stringify([...request.cookies])).not.toContain("valid");
    });

    it("signed out, is also the browser's: signing in to accept an Invitation goes on in it", async () => {
        await choose("/invitation/valid", "es-419");
        expect(await languageOf("/sign-in")).toBe("es-419");
    });

    it("elsewhere is still the account's", async () => {
        request.session = signedIn;
        await choose("/settings", "pt-BR");
        expect(updatePreferences).toHaveBeenCalledWith(expect.anything(), { locale: "pt-BR" });
        expect(request.cookies.get("locale")).toBe("pt-BR");
    });
});
