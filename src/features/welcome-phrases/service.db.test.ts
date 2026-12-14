import { describe, expect, it } from "vitest";
import { updatePreferences } from "@/features/preferences/service";
import { apiKeyActorFor, regularLogin } from "@test/db/factories";
import { welcomePhrasesAt, welcomePhrasesFor } from "./service";

// Which language and time zone the phrases come in; the moment and the draw are in service.test.ts

// 22:00 in Tokyo, 10:00 in São Paulo and 13:00 in UTC, the test Instance's default: night, morning and afternoon
const NOW = new Date("2026-12-15T13:00:00Z");
const TOKYO_MORNING = new Date("2026-12-15T20:00:00Z");
const SAO_PAULO_NOON = new Date("2026-12-15T15:00:00Z");
const UTC_NIGHT = new Date("2026-12-15T18:00:00Z");

describe("the language and time zone of the phrases", () => {
    it("are the ones asked for, over the caller's preference", async () => {
        const { actor } = await regularLogin();
        await updatePreferences(actor, { locale: "es-419", timeZone: "Asia/Tokyo" });

        const asked = { language: "pt-BR", timeZone: "America/Sao_Paulo" } as const;
        const phrases = await welcomePhrasesFor(actor, asked, "en", NOW);

        expect(phrases).toMatchObject({ language: "pt-BR", validUntil: SAO_PAULO_NOON });
        expect(phrases).toEqual(welcomePhrasesAt(NOW, asked));
    });

    it("else follow the caller's preference, an API key's owner included", async () => {
        const { login, actor } = await regularLogin();
        await updatePreferences(actor, { locale: "es-419", timeZone: "Asia/Tokyo" });

        for (const caller of [actor, apiKeyActorFor(login)]) {
            expect(await welcomePhrasesFor(caller, {}, "pt-BR", NOW)).toMatchObject({ language: "es-419", validUntil: TOKYO_MORNING });
        }
    });

    it("are settled one apart from the other", async () => {
        const { actor } = await regularLogin();
        await updatePreferences(actor, { locale: "es-419", timeZone: "Asia/Tokyo" });

        expect(await welcomePhrasesFor(actor, { language: "en" }, null, NOW)).toMatchObject({
            language: "en",
            validUntil: TOKYO_MORNING,
        });
    });

    it("else follow the language the device asks for and the Instance's default time zone", async () => {
        const { actor } = await regularLogin();

        for (const caller of [null, actor]) {
            expect(await welcomePhrasesFor(caller, {}, "pt-PT,en;q=0.5", NOW)).toMatchObject({ language: "pt-BR", validUntil: UTC_NIGHT });
        }
    });

    it("else follow the Instance's default language", async () => {
        expect((await welcomePhrasesFor(null, {}, null, NOW)).language).toBe("en");
        expect((await welcomePhrasesFor(null, {}, "fr-FR", NOW)).language).toBe("en");
    });
});
