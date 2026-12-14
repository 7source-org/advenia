import { expect, test } from "@playwright/test";
import { newUserContext } from "../setup/users";

const SUBJECTS = ["home", "access", "schedules", "services", "ministries", "people", "swaps", "administration"];

test.describe("the Welcome phrases API", () => {
    test.describe("without a login", () => {
        test.use({ storageState: { cookies: [], origins: [] } });

        test("answers one phrase for each subject, with its verse, until the next part of the day", async ({ request }) => {
            const response = await request.get("/api/v1/welcome-phrases?language=pt-BR&timeZone=America/Sao_Paulo");
            const body = await response.json();

            expect(response.status()).toBe(200);
            expect(body.language).toBe("pt-BR");
            expect(body.phrases.map(({ subject }: { subject: string }) => subject)).toEqual(SUBJECTS);
            for (const phrase of body.phrases) {
                expect(phrase).toEqual({
                    subject: expect.any(String),
                    phrase: expect.stringMatching(/\S/),
                    emoji: expect.stringMatching(/^\p{Extended_Pictographic}/u),
                    verse: expect.stringMatching(/\S/),
                    reference: expect.stringMatching(/ \d+:\d+/),
                    translation: "ARA",
                });
            }
            const untilNext = new Date(body.validUntil).getTime() - Date.now();
            expect(untilNext).toBeGreaterThan(-60_000);
            expect(untilNext).toBeLessThanOrEqual(11 * 3_600_000);
            // 05:00, 12:00 or 18:00 in São Paulo
            expect(body.validUntil).toMatch(/T(08|15|21):00:00\.000Z$/);
        });

        test("uses the language the device asks for, else the Instance's default", async ({ request }) => {
            const language = async (acceptLanguage: string) =>
                (await (await request.get("/api/v1/welcome-phrases", { headers: { "accept-language": acceptLanguage } })).json()).language;

            expect(await language("es-MX,en;q=0.5")).toBe("es-419");
            expect(await language("fr-FR")).toBe("en");
        });

        for (const query of ["language=fr", "language=pt", "timeZone=Mars/Olympus"]) {
            test(`refuses ${query}`, async ({ request }) => {
                const response = await request.get(`/api/v1/welcome-phrases?${query}`);

                expect(response.status()).toBe(400);
                expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
            });
        }

        test("refuses an API key that isn't valid instead of answering as anonymous", async ({ request }) => {
            const response = await request.get("/api/v1/welcome-phrases", { headers: { "x-api-key": "sk_not-a-real-key" } });

            expect(response.status()).toBe(401);
        });

        test("is documented as public, with the subject of each screen and those without a phrase", async ({ request }) => {
            const operation = (await (await request.get("/api/docs")).json()).paths["/api/v1/welcome-phrases"].get;

            expect(operation.security).toEqual([]);
            for (const subject of SUBJECTS) expect(operation.description).toContain(`| \`${subject}\` |`);
            expect(operation.description).toContain("a Response link before confirming");
        });
    });

    test("follows the caller's preferences, and what the client names over them", async ({ browser, baseURL }) => {
        const { context } = await newUserContext(browser, baseURL!);
        await context.request.patch("/api/v1/me/preferences", { data: { locale: "es-419", timeZone: "Asia/Tokyo" } });

        const own = await (await context.request.get("/api/v1/welcome-phrases")).json();
        expect(own.language).toBe("es-419");
        // 05:00, 12:00 or 18:00 in Tokyo
        expect(own.validUntil).toMatch(/T(20|03|09):00:00\.000Z$/);

        const named = await (await context.request.get("/api/v1/welcome-phrases?language=en")).json();
        expect(named.language).toBe("en");
        expect(named.phrases[0].translation).toBe("KJV");
        await context.close();
    });
});
