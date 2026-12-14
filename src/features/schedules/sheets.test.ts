// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { readPdf } from "@test/helpers/pdf";
import { versesIn } from "@test/helpers/verses";
import type { Locale } from "@/i18n/config";
import type { MonthlySchedule, SheetPerson, SheetPosition, UnifiedSchedule } from "./schemas";
import { sheetLabels } from "./sheet-labels";
import { monthlySheetsPdf } from "./monthly-sheet";
import { BLANK_LINE } from "./sheet-document";
import { unifiedSheetsPdf } from "./unified-sheet";

// Each test lays out several whole PDFs: on a busy machine some take more than the default 5 s
vi.setConfig({ testTimeout: 30_000 });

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

/** A sheet read back, the verse that ends it apart from the text of its pages: at most one a page, reference beside it. */
async function readSheet(pdf: Uint8Array, locale: Locale) {
    const read = await readPdf(pdf);
    const verses = read.pages.map((page) => {
        const [verse = null, ...others] = versesIn(page, locale);
        expect(others).toEqual([]);
        return verse;
    });
    const pages = read.pages.map((page, index) => {
        const verse = verses[index];
        if (!verse) return page;
        expect(page).toContain(`${verse.text} ${verse.reference}`);
        return page.replace(`${verse.text} ${verse.reference} `, "");
    });
    const blanks = read.strokes.map((page) => page[BLANK_LINE] ?? 0);
    return { ...read, pages, verses, text: pages.join(" "), blanks };
}

async function sheet(
    ministries: UnifiedSchedule["ministries"],
    locale: Locale = "pt-BR",
    overrides: Partial<typeof service> = {},
    churchName = church.name,
) {
    // 23:40 of the day before in São Paulo
    const generatedAt = new Date("2027-01-13T02:40:00Z");
    const pdf = await unifiedSheetsPdf([{ service: { ...service, ...overrides }, ministries }], await sheetLabels(locale), {
        church: { ...church, name: churchName },
        generatedAt,
    });
    return readSheet(pdf, locale);
}

/** Where the paper ends for text: A4 less the margin, in points. */
const RIGHT_MARGIN = 595.28 - 36;
const LONG_WORDS = ["MARIA CONSTANTINOPOULOS", "Hubert Wolfeschlegelsteinhausen", "maria.aparecida.albuquerque.vasconcelos@example.com"];

describe("unifiedSheetsPdf", () => {
    it.each(LONG_WORDS)("keeps both columns within the margins beside a long word: %s", async (name) => {
        const { pieces, text } = await sheet([
            ministry("Música", [position("Vozes", [named(name)])]),
            ministry("Recepção", [position("Portas", [named("Ana Beatriz Moreira de Carvalho")])]),
        ]);

        expect(pieces.flat().filter(({ right }) => right > RIGHT_MARGIN + 0.5)).toEqual([]);
        expect(text.replaceAll(" ", "")).toContain(name.replaceAll(" ", ""));
    });

    it("names the Church, the Service, its date and hours, and each Ministry's Positions over their people", async () => {
        const { pages, fonts, blanks } = await sheet([
            ministry("Música", [
                position("Regência", [named("Ana Beatriz Moreira")]),
                position("Vozes", [named("Iñaki Muñoz"), named("João Gonçalves")], 1),
            ]),
            ministry("Recepção", [position(null, [named("Lúcia Ferreira")])]),
        ]);

        expect(fonts).toEqual(["Outfit-Oblique", "Outfit-Regular", "Outfit-SemiBold"]);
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

describe("monthlySheetsPdf", () => {
    /** A Service of January 2027, on this day. */
    const on = (day: number, positions: SheetPosition[], overrides: Partial<typeof service> = {}): MonthlySchedule["services"][number] => ({
        service: { ...service, id: `${day}`, localDate: `2027-01-${String(day).padStart(2, "0")}`, ...overrides },
        positions,
    });
    const DAYS = [2, 6, 9, 13, 16, 17, 20, 23, 27, 30];
    /** A Service of this many Positions, one person in each. */
    const withPositions = (day: number, count: number) =>
        on(
            day,
            Array.from({ length: count }, (_, index) => position(`Função ${index + 1}`, [named(`Pessoa ${day}-${index + 1}.`)])),
        );

    async function month(services: MonthlySchedule["services"], locale: Locale = "pt-BR", name = "Som e mídia") {
        const pdf = await monthlySheetsPdf(
            [{ month: "2027-01", ministry: { ministryId: "m", name }, services }],
            await sheetLabels(locale),
            {
                church,
                generatedAt: new Date("2027-01-13T02:40:00Z"),
            },
        );
        const read = await readSheet(pdf, locale);
        return { ...read, sizes: Object.fromEntries(read.pieces.flat().map(({ text, size }) => [text, size])) };
    }

    it("names the Church, the month and the Ministry, then each Service's day, hours and Positions beside their people", async () => {
        const { pages, fonts, blanks } = await month([
            on(9, [position("Som", [named("João Gonçalves")]), position("Projeção", [named("Iñaki Muñoz")], 1)]),
            on(16, [position("Som", [named("Zoe Pending", { awaitingConsent: true })])], { name: "Culto Jovem", startTime: "17:00" }),
        ]);

        expect(fonts).toEqual(["Outfit-Oblique", "Outfit-Regular", "Outfit-SemiBold"]);
        expect(pages).toEqual([
            [
                "Igreja Adventista Central · Janeiro de 2027 Som e mídia",
                "9 SÁB Culto Divino 10:30 – 12:00 Som João Gonçalves Projeção Iñaki Muñoz",
                "16 SÁB Culto Jovem 17:00 – 12:00 Som",
                "Igreja Adventista Central Gerada em 12 de janeiro de 2027 às 23:40 · Advenia",
            ].join(" "),
        ]);
        // The vacancy and who awaits Consent, alike
        expect(blanks).toEqual([2]);
    });

    it("writes the month, the weekdays and the hours in English and Spanish", async () => {
        const services = [on(13, [position("A", [named("Ana")])], { startTime: "22:00", endTime: "01:00", endsNextDay: true })];
        const { text: english } = await month(services, "en");
        expect(english).toContain("Central · January 2027 Som e mídia 13 WED Culto Divino 10:00 PM – 1:00 AM (next day)");
        const { text: spanish } = await month(services, "es-419");
        expect(spanish).toContain("Central · Enero de 2027 Som e mídia 13 MIÉ Culto Divino 10:00 p.m. – 1:00 a.m. (día siguiente)");
    });

    it("names the implicit Position only when the sheet has others", async () => {
        const alone = [on(9, [position(null, [named("Ana"), named("Bia")])]), on(16, [position(null, [named("Caio")])])];
        expect((await month(alone)).text).toContain("12:00 Ana Bia 16 SÁB Culto Divino 10:30 – 12:00 Caio Igreja");

        const { text } = await month([...alone, on(23, [position("Vozes", [named("Davi")])])]);
        expect(text).toContain("12:00 Geral Ana Bia 16 SÁB Culto Divino 10:30 – 12:00 Geral Caio 23");
    });

    it("fits ten Services of three Positions on a page, in larger type than a month that does not", async () => {
        const small = await month(DAYS.map((day) => withPositions(day, 3)));
        expect(small.pages).toHaveLength(1);

        const large = await month(DAYS.map((day) => withPositions(day, 7)));
        expect(large.pages).toHaveLength(2);
        expect(large.pages[1]).toContain("Igreja Adventista Central · Som e mídia · Janeiro de 2027");
        expect(large.pages[0]).not.toContain("Igreja Adventista Central · Som e mídia");

        const few = await month([withPositions(9, 3)]);
        // People in 10 points at least, as in the prototype
        expect(large.sizes["Pessoa 2-1."]).toBe(10);
        expect(small.sizes["Pessoa 2-1."]).toBeGreaterThan(10);
        expect(few.sizes["Pessoa 9-1."]).toBeGreaterThanOrEqual(small.sizes["Pessoa 2-1."]!);
    });

    it("lists two Services of a day apart, each with its hours", async () => {
        const { text } = await month([
            on(16, [position("Som", [named("Ana")])]),
            on(16, [position("Som", [named("Bia")])], { id: "evening", name: "Culto Jovem", startTime: "17:00", endTime: "18:30" }),
        ]);

        expect(text).toContain("16 SÁB Culto Divino 10:30 – 12:00 Som Ana 16 SÁB Culto Jovem 17:00 – 18:30 Som Bia");
    });

    it("keeps each Service whole on its page when it fits", async () => {
        const { pages } = await month(DAYS.map((day) => withPositions(day, 11)));

        expect(pages.length).toBeGreaterThan(1);
        for (const day of DAYS) {
            const holding = pages.filter((page) => page.includes(`Pessoa ${day}-`));
            expect(holding).toHaveLength(1);
            for (let index = 1; index <= 11; index += 1) expect(holding[0]).toContain(`Pessoa ${day}-${index}.`);
        }
    });

    it("repeats the day and the Service over the rest of one longer than a page, losing no one", async () => {
        const people = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => named(`${prefix}${index + 1}.`));
        const { pages, text } = await month([
            withPositions(2, 3),
            on(9, [position("Coral", people(120, "Coral-")), position("Cordas", people(70, "Cordas-"))], { name: "Cantata" }),
            withPositions(16, 3),
        ]);

        const holding = pages.filter((page) => /Coral-\d/.test(page));
        expect(holding.length).toBeGreaterThan(1);
        for (const page of holding) expect(page).toContain("9 SÁB Cantata 10:30 – 12:00");
        for (let index = 1; index <= 120; index += 1) expect(text.split(`Coral-${index}.`)).toHaveLength(2);
        for (let index = 1; index <= 70; index += 1) expect(text.split(`Cordas-${index}.`)).toHaveLength(2);
        expect(text.split("Pessoa 16-1.")).toHaveLength(2);
    });

    it("never splits a Service about as tall as a page unless it must, nor ends in a blank page", async () => {
        for (const size of [42, 44, 46, 48, 50, 52, 54, 56]) {
            const people = Array.from({ length: size }, (_, index) => named(`N${index}.`));
            const { pages } = await month([on(9, [position("Coral", people)])]);
            const holding = pages.filter((page) => /N\d/.test(page));
            // Split only when one page cannot hold it: then the first of its pages is full
            const onFirst = holding[0]!.match(/N\d+\./g)!.length;
            expect(holding.length === 1 || onFirst > 40, `${size}`).toBe(true);
            for (const page of holding) expect(page, `${size}`).toContain("9 SÁB Culto Divino");
            expect(pages.at(-1), `${size}`).toMatch(/N\d/);
        }
    });

    it.each(LONG_WORDS)("keeps both halves of a row within the margins beside a long word: %s", async (name) => {
        const positions = (size: number) => [
            position(
                "Coordenação de transmissão",
                Array.from({ length: size }, () => named(name)),
            ),
            position(
                "Coordenação de projeção",
                Array.from({ length: size }, () => named("Ana Beatriz Moreira de Carvalho")),
            ),
        ];
        // Whole on its page, and longer than one
        for (const size of [1, 70]) {
            const { pieces, text } = await month([on(9, positions(size))]);
            expect(pieces.flat().filter(({ right }) => right > RIGHT_MARGIN + 0.5)).toEqual([]);
            expect(text.replaceAll(" ", "")).toContain(name.replaceAll(" ", ""));
        }
    });

    it("lists a Position's people with no gap beside a name that wraps", async () => {
        const gaps = async (size: number) => {
            const people = Array.from({ length: size }, (_, index) => named(`N${index}.`));
            const { pieces } = await month([on(9, [position("Operador de câmera e transmissão ao vivo", people), position("Som", [])])]);
            const [first, second, third] = ["N0.", "N1.", "N2."].map((text) => pieces.flat().find((piece) => piece.text === text)!.y);
            return [first! - second!, second! - third!];
        };

        for (const size of [3, 130]) {
            const [first, second] = await gaps(size);
            expect(first, `${size}`).toBeCloseTo(second!, 0);
        }
    });

    it("wraps long names and cuts none of them", async () => {
        const name = "Maria Aparecida do Perpétuo Socorro de Albuquerque Vasconcelos e Silva Nascimento dos Santos";
        const { text } = await month(
            [on(9, [position(`Função ${name}`, [named(name)]), position("Som", [named("Ana")])], { name: `Culto ${name}` })],
            "pt-BR",
            `Ministério ${name}`,
        );

        for (const whole of [`Ministério ${name}`, `Culto ${name}`, `Função ${name}`, ` ${name} Som Ana`]) expect(text).toContain(whole);
    });
});

describe("several sheets in one file", () => {
    const options = { church, generatedAt: new Date("2027-01-13T02:40:00Z") };

    it("starts each Ministry on a new page, its own heading repeated over the pages that follow", async () => {
        const of = (name: string, size: number) => ({
            month: "2027-01",
            ministry: { ministryId: name, name },
            services: Array.from({ length: size }, (_, index) => ({
                service: { ...service, id: `${index}`, localDate: `2027-01-${String(index + 1).padStart(2, "0")}` },
                positions: Array.from({ length: 7 }, (_position, place) => position(`F${place}`, [named(`${name} ${index}.${place}`)])),
            })),
        });

        const { pages } = await readPdf(
            await monthlySheetsPdf([of("Coral", 2), of("Música", 14), of("Som", 2)], await sheetLabels("pt-BR"), options),
        );

        // Whole atop the first page of each, small on the others, never another sheet's
        const heading = (page: string) => page.match(/Central · (Janeiro de 2027 \S+|\S+ · Janeiro de 2027)/g);
        expect(pages.map(heading)).toEqual([
            ["Central · Janeiro de 2027 Coral"],
            ["Central · Janeiro de 2027 Música"],
            ...pages.slice(2, -1).map(() => ["Central · Música · Janeiro de 2027"]),
            ["Central · Janeiro de 2027 Som"],
        ]);
        expect(pages.length).toBeGreaterThan(3);
        for (const page of pages) expect(page).toContain("Gerada em 12 de janeiro de 2027");
        for (const name of ["Coral", "Som"]) expect(pages.filter((page) => page.includes(`${name} 0.0`))).toHaveLength(1);
    });

    it("starts each Service on a new page, its own heading repeated over the pages that follow", async () => {
        const of = (name: string, teams: number) => ({
            service: { ...service, id: name, name },
            ministries: Array.from({ length: teams }, (_, index) => team(`${name}-${index}`, 14)),
        });

        const { pages } = await readPdf(
            await unifiedSheetsPdf([of("Culto Divino", 8), of("Culto Jovem", 1)], await sheetLabels("pt-BR"), options),
        );

        const heading = (page: string) => page.match(/Central (· )?Culto \S+ (· )?Sábado/g);
        expect(pages.map(heading)).toEqual([
            ["Central Culto Divino Sábado"],
            ...pages.slice(1, -1).map(() => ["Central · Culto Divino · Sábado"]),
            ["Central Culto Jovem Sábado"],
        ]);
        expect(pages.length).toBeGreaterThan(2);
    });
});

describe("the verse that ends a sheet", () => {
    const options = { church, generatedAt: new Date("2027-01-13T02:40:00Z") };
    const crew = (size: number) => Array.from({ length: size }, (_, index) => named(`N${index}.`));
    const monthly = (ministryId: string, month = "2027-01", people = crew(2)): Parameters<typeof monthlySheetsPdf>[0][number] => ({
        month,
        ministry: { ministryId, name: "Música" },
        services: [{ service: { ...service, localDate: `${month}-16` }, positions: [position("Vozes", people)] }],
    });
    const unified = (id: string, people = crew(2)): Parameters<typeof unifiedSheetsPdf>[0][number] => ({
        service: { ...service, id },
        ministries: [ministry("Música", [position("Vozes", people)])],
    });
    const readMonthly = async (schedules: ReturnType<typeof monthly>[], locale: Locale = "pt-BR") =>
        readSheet(await monthlySheetsPdf(schedules, await sheetLabels(locale), options), locale);
    const readUnified = async (schedules: ReturnType<typeof unified>[], locale: Locale = "pt-BR") =>
        readSheet(await unifiedSheetsPdf(schedules, await sheetLabels(locale), options), locale);
    const IDS = ["a", "b", "c", "d", "e", "f"];

    it.each([
        ["pt-BR", "ARA"],
        ["en", "KJV"],
        ["es-419", "RVR1960"],
    ] as const)("stands alone for the sheet's subject, in the Church's language: %s", async (locale, translation) => {
        for (const id of IDS) {
            const [ofMonth] = (await readMonthly([monthly(id)], locale)).verses;
            expect(ofMonth!.subjects).toContain("schedules");
            expect(ofMonth!.reference).toContain(`(${translation})`);
            const [ofService] = (await readUnified([unified(id)], locale)).verses;
            expect(ofService!.subjects).toContain("services");
            expect(ofService!.reference).toContain(`(${translation})`);
        }
    });

    it.each([
        ["monthly", () => readMonthly([monthly("m")])],
        ["unified", () => readUnified([unified("s")])],
    ])("is centred under the rest of a %s sheet, in italics, its reference small beside it", async (_, read) => {
        const { pieces, verses, fonts } = await read();
        const placed = pieces[0]!.filter(({ y }) => y < 841.89 - 36 && y > 44);
        const last = placed.findIndex(({ text }) => text.startsWith("N1."));
        const ofVerse = placed.slice(last + 1);
        const words = ofVerse
            .map(({ text }) => text.trim())
            .join(" ")
            .replace(/\s+/g, " ");

        expect(fonts).toContain("Outfit-Oblique");
        expect(words).toBe(`${verses[0]!.text} ${verses[0]!.reference}`);
        expect(Math.max(...ofVerse.map(({ y }) => y))).toBeLessThan(placed[last]!.y);
        // Every line as far from one edge of the paper as from the other
        for (const line of new Set(ofVerse.map(({ y }) => y))) {
            const onLine = ofVerse.filter(({ y }) => y === line);
            const [left, right] = [Math.min(...onLine.map((piece) => piece.left)), Math.max(...onLine.map((piece) => piece.right))];
            expect(Math.abs(left - (595.28 - right))).toBeLessThan(3);
        }
        expect(ofVerse.at(-1)!.size).toBeLessThan(ofVerse[0]!.size);
    });

    it("is the same when the sheet is printed again, even after its Schedule changed, and another for other sheets", async () => {
        const verseOf = async (read: ReturnType<typeof readMonthly>) => (await read).verses[0]!.text;

        expect(await verseOf(readMonthly([monthly("m", "2027-01", crew(9))]))).toBe(await verseOf(readMonthly([monthly("m")])));
        expect(await verseOf(readUnified([unified("s", crew(9))]))).toBe(await verseOf(readUnified([unified("s")])));

        const drawn = async (reads: ReturnType<typeof readMonthly>[]) => new Set(await Promise.all(reads.map(verseOf))).size;
        expect(await drawn(IDS.map((id) => readMonthly([monthly(id)])))).toBeGreaterThan(1);
        expect(
            await drawn(["01", "02", "03", "04", "05", "06"].map((month) => readMonthly([monthly("m", `2027-${month}`)]))),
        ).toBeGreaterThan(1);
        expect(await drawn(IDS.map((id) => readUnified([unified(id)])))).toBeGreaterThan(1);
    });

    it("is, in a file of a whole month, the one each sheet has when printed alone", async () => {
        const together = {
            monthly: (await readMonthly(IDS.map((id) => monthly(id)))).verses,
            unified: (await readUnified(IDS.map((id) => unified(id)))).verses,
        };
        const alone = {
            monthly: await Promise.all(IDS.map(async (id) => (await readMonthly([monthly(id)])).verses[0])),
            unified: await Promise.all(IDS.map(async (id) => (await readUnified([unified(id)])).verses[0])),
        };

        expect(together).toEqual(alone);
        expect(together.monthly.every(Boolean) && together.unified.every(Boolean)).toBe(true);
    });

    // The pages and the size of the names are those the sheets had before they carried verses
    it.each([
        [1, 1, 13],
        [15, 1, 13],
        [16, 1, 12],
        [18, 1, 12],
        [19, 1, 11],
        [21, 1, 11],
        [22, 1, 10],
        [25, 1, 10],
        [26, 2, 10],
        [60, 2, 10],
    ])("costs a month of %i more people neither a page nor the size of its type", async (size, pageCount, typeSize) => {
        const day = (number: number, positions: SheetPosition[]) => ({
            service: { ...service, id: `${number}`, localDate: `2027-01-${String(number).padStart(2, "0")}` },
            positions,
        });
        const trio = ["Som", "Projeção", "Câmera"].map((name) => position(name, [named("Ana")]));
        const services = [...[2, 6, 9, 13, 16, 17].map((number) => day(number, trio)), day(30, [position("Coral", crew(size))])];
        const { pages, pieces, verses } = await readMonthly([
            { month: "2027-01", ministry: { ministryId: "m", name: "Som e mídia" }, services },
        ]);

        expect(pages).toHaveLength(pageCount);
        expect(pieces.flat().find(({ text }) => text === "N0.")!.size).toBe(typeSize);
        // Only on the last page, which is never the verse's alone
        expect(verses.slice(0, -1).every((verse) => verse === null)).toBe(true);
        expect(pages.at(-1)).toContain(`N${size - 1}.`);
    });

    // One more person and each full sheet takes another page, as before it carried verses
    it.each([
        ["monthly", (size: number) => readMonthly([monthly("m", "2027-01", crew(size))]), { onePage: 48, twoPages: 95, room: 60 }],
        ["unified", (size: number) => readUnified([unified("s", crew(size))]), { onePage: 35, twoPages: 76, room: 50 }],
    ])("is left out of a %s sheet whose last page is full, and ends the last of several that has room", async (_, read, sizes) => {
        const carried = async (size: number) => (await read(size)).verses.map(Boolean);

        expect(await carried(sizes.onePage)).toEqual([false]);
        expect(await carried(sizes.twoPages)).toEqual([false, false]);
        expect(await carried(sizes.room)).toEqual([false, true]);
    });
});
