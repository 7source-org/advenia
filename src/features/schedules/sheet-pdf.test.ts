// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readPdf } from "@test/helpers/pdf";
import type { Locale } from "@/i18n/config";
import type { SheetPerson, SheetPosition, UnifiedSchedule } from "./schemas";
import { sheetLabels } from "./sheet-labels";
import { BLANK_LINE, unifiedSheetPdf } from "./sheet-pdf";

const named = (name: string, marks: Partial<SheetPerson> = {}): SheetPerson => ({
    person: { personId: name, name },
    awaitingConsent: false,
    removed: false,
    ...marks,
});
const position = (name: string | null, people: SheetPerson[], vacancies = 0): SheetPosition => ({
    positionId: name ?? "implicit",
    name,
    people,
    vacancies,
});
const ministry = (name: string, positions: SheetPosition[]): UnifiedSchedule["ministries"][number] => ({
    ministryId: name,
    name,
    positions,
});
/** A Ministry of this many people, each named after it: "Coral 1", "Coral 2"... */
const team = (name: string, size: number) =>
    ministry(name, [
        position(
            "Equipe",
            Array.from({ length: size }, (_, index) => named(`${name} ${index + 1}.`)),
        ),
    ]);

const service: UnifiedSchedule["service"] = {
    id: "s",
    name: "Culto Divino",
    localDate: "2027-01-16",
    startTime: "10:30",
    endTime: "12:00",
    endsNextDay: false,
    timeZone: "America/Sao_Paulo",
    status: "scheduled",
    timeStatus: "resolved",
    hasStarted: false,
};
const church = { name: "Igreja Adventista Central", timeZone: "America/Sao_Paulo" };

async function sheet(
    ministries: UnifiedSchedule["ministries"],
    locale: Locale = "pt-BR",
    overrides: Partial<typeof service> = {},
    churchName = church.name,
) {
    // 23:40 of the day before in São Paulo
    const generatedAt = new Date("2027-01-13T02:40:00Z");
    const pdf = await unifiedSheetPdf({ service: { ...service, ...overrides }, ministries }, await sheetLabels(locale), {
        church: { ...church, name: churchName },
        generatedAt,
    });
    const { pages, fonts, strokes } = await readPdf(pdf);
    return { pages, fonts, text: pages.join(" "), blanks: strokes.map((page) => page[BLANK_LINE] ?? 0) };
}

describe("unifiedSheetPdf", () => {
    it("names the Church, the Service, its date and hours, and each Ministry's Positions over their people", async () => {
        const { pages, fonts, blanks } = await sheet([
            ministry("Música", [
                position("Regência", [named("Ana Beatriz Moreira")]),
                position("Vozes", [named("Iñaki Muñoz"), named("João Gonçalves")], 1),
            ]),
            ministry("Recepção", [position(null, [named("Lúcia Ferreira")])]),
        ]);

        expect(fonts).toEqual(["Outfit-Regular", "Outfit-SemiBold"]);
        expect(pages).toHaveLength(1);
        // The whole text of the page: nothing about who answered, how many places or which are open
        expect(pages[0]).toBe(
            [
                "Igreja Adventista Central Culto Divino Sábado, 16 de janeiro de 2027 · 10:30 – 12:00",
                "Música Regência Ana Beatriz Moreira Vozes Iñaki Muñoz João Gonçalves",
                "Recepção Lúcia Ferreira",
                "Igreja Adventista Central Gerada em 12 de janeiro de 2027 às 23:40 · Advenia",
            ].join(" "),
        );
        expect(blanks).toEqual([1]);
    });

    it("writes the date, the hours and when it was generated in English and Spanish", async () => {
        const { text: english } = await sheet([team("Music", 1)], "en");
        expect(english).toContain("Saturday, January 16, 2027 · 10:30 AM – 12:00 PM");
        expect(english).toContain("Generated on January 12, 2027 at 11:40 PM · Advenia");
        const { text: spanish } = await sheet([team("Música", 1)], "es-419", { startTime: "23:00", endTime: "01:00", endsNextDay: true });
        expect(spanish).toContain("Sábado, 16 de enero de 2027 · 11:00 p.m. – 1:00 a.m. (día siguiente)");
        expect(spanish).toContain("Generada el 12 de enero de 2027 a las 11:40 p.m. · Advenia");
    });

    it("leaves one blank line for a vacancy, someone awaiting Consent and a removed person alike, with no word about why", async () => {
        const unnamed = { person: null, awaitingConsent: false, removed: false };
        const { text, blanks } = await sheet([
            ministry("Música", [
                position("Vozes", [
                    named("Zoe Pending", { awaitingConsent: true }),
                    { ...unnamed, awaitingConsent: true },
                    { ...unnamed, removed: true },
                    named("Ana Moreira"),
                ]),
                position(null, [], 2),
            ]),
        ]);

        expect(blanks).toEqual([5]);
        expect(text).not.toContain("Zoe");
        // General, the implicit Position, is named beside Vozes
        expect(text).toContain("Música Vozes Ana Moreira Geral Igreja Adventista Central Gerada");
    });

    it("wraps a long name and cuts none of it", async () => {
        const name = "Maria Aparecida do Perpétuo Socorro de Albuquerque Vasconcelos e Silva Nascimento dos Santos";
        const { text } = await sheet([ministry(`Ministério ${name}`, [position(`Função ${name}`, [named(name)])])]);

        expect(text).toContain(`Ministério ${name} Função ${name} ${name}`);
    });

    it("keeps each card whole in its column and page when it fits, repeating the sheet's heading on the pages after the first", async () => {
        const names = Array.from({ length: 12 }, (_, index) => `Equipe${index + 1}`);
        const { pages, text } = await sheet(names.map((name) => team(name, 14)));

        expect(pages.length).toBeGreaterThan(1);
        for (const name of names) {
            // Once in the whole file, its people right after it: never continued in another column or page
            const people = Array.from({ length: 14 }, (_, index) => `${name} ${index + 1}.`).join(" ");
            expect(text.split(`${name} Equipe `)).toHaveLength(2);
            expect(text).toContain(`${name} Equipe ${people}`);
        }
        const heading = "Igreja Adventista Central · Culto Divino · Sábado, 16 de janeiro de 2027 · 10:30 – 12:00";
        expect(pages.map((page) => page.includes(heading))).toEqual(pages.map((_, index) => index > 0));
        for (const page of pages) expect(page).toContain("Gerada em 12 de janeiro de 2027");
    });

    it("repeats the Ministry's name over the rest of a card longer than a page, losing no one", async () => {
        const { pages, text } = await sheet([team("Recepção", 3), team("Coral", 130), team("Diáconos", 4)]);

        expect(pages.length).toBeGreaterThan(2);
        for (const page of pages.filter((content) => /Coral \d/.test(content))) expect(page).toMatch(/Coral (Equipe )?Coral \d+\./);
        for (let index = 1; index <= 130; index += 1) expect(text.split(`Coral ${index}.`)).toHaveLength(2);
        for (let index = 1; index <= 4; index += 1) expect(text.split(`Diáconos ${index}.`)).toHaveLength(2);
    });

    it("wraps a long heading on the pages after the first, date and hours included, above the cards", async () => {
        const longChurch = "Igreja Adventista do Sétimo Dia Central de São José dos Campos e Região do Vale do Paraíba Paulista";
        const name =
            "CULTO DIVINO DE AÇÃO DE GRAÇAS COM SANTA CEIA E BATISMO DA PRIMAVERA, COM A PARTICIPAÇÃO DOS CORAIS DO DISTRITO NORTE";
        const { pages } = await sheet(
            Array.from({ length: 8 }, (_, index) => team(`Equipe${index + 1}`, 14)),
            "pt-BR",
            { name },
            longChurch,
        );

        expect(pages.length).toBeGreaterThan(1);
        for (const page of pages.slice(1)) {
            expect(page).toContain(`${longChurch} · ${name} · Sábado, 16 de janeiro de 2027 · 10:30 – 12:00`);
        }
    });

    it.each([
        [
            "many Positions of one person",
            [15, 16, 17, 18],
            (size: number) => Array.from({ length: size }, (_, index) => position(`F${index}`, [named("Ana")])),
        ],
        [
            "one Position of many people",
            [37, 38, 39, 40, 41, 42],
            (size: number) => [
                position(
                    "Vozes",
                    Array.from({ length: size }, (_, index) => named(`N${index}`)),
                ),
            ],
        ],
    ])("never ends in a blank page, for a card about as tall as one: %s", async (_, sizes, positionsOf) => {
        for (const size of sizes) {
            const { pages } = await sheet([ministry("Música", positionsOf(size))]);
            for (const page of pages.slice(1)) expect(page, `${size}`).toContain("Música");
        }
    });

    it("names a Position once, however many its people", async () => {
        const { pages, text } = await sheet([team("Coral", 30)]);

        expect(pages).toHaveLength(1);
        expect(text.split("Equipe")).toHaveLength(2);
    });
});
